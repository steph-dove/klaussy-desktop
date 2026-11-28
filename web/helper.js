// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Browser-mode helper: runs the desktop app's main process without Electron and
// serves the renderer to a browser tab on 127.0.0.1.
//
//   npm run web                    (ELECTRON_RUN_AS_NODE=1 electron web/helper.js)
//   npm run web -- --status        is it running, and which browsers are paired
//   npm run web -- --unpair <id>   forget one browser (an id or a prefix from --status)
//   npm run web -- --unpair-all    forget every paired browser, open tabs included
//   npm run web -- --hosted        open the hosted UI (desktop.maussian.ai) instead
//   npm run web -- --stop          stop a running helper
//   npm run web -- --background    start without opening or printing a link (at login)
// The installed helper (scripts/build-helper.js) runs this under plain Node
// through its `maussian` launcher, which sets MAUSSIAN_LAUNCHER.
//
// It runs under Electron's Node so node-pty keeps the ABI it was rebuilt for.
// require('electron') resolves to web/electron-shim.js, so main.js and every
// handler in main/ipc load unchanged. The browser runs the real preload.js with
// web/bridge.js standing in for ipcRenderer over a WebSocket.
//
// Security (a localhost server that can open shells is remote code execution
// for any page that reaches it). The checks themselves live in web/guards.js:
//   * listens on 127.0.0.1 only;
//   * every HTTP request must carry a Host of 127.0.0.1:<port> or
//     localhost:<port> (DNS rebinding);
//   * every POST and the WebSocket require an allowed Origin: the helper's own,
//     or the hosted UI's (guards.hostedUi), which alone gets CORS headers;
//   * a browser pairs once with a one-time code from the helper's link and a
//     non-extractable WebCrypto key, then signs in by signing a challenge
//     (main/util/web-pairing.js). The session ticket it gets lives only in this
//     process's memory; /__bind, /__sync and the socket all require one;
//   * a malformed request gets a 400, never an exception: any website can send
//     requests here, and a crash would take every running agent with it.
// Static files come from an allowlist of folders and are not secret.
//
// Stop it with Ctrl-C or SIGTERM; it saves sessions first.

const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const guards = require('./guards');
const policy = require('./window-policy');
const pages = require('./pages');

const SHIM = require.resolve('./electron-shim');
// electron-log picks its plain-Node build outside Electron, which has no
// initialize(); main/ expects the main-process build.
const ELECTRON_LOG_MAIN = require.resolve('electron-log/main');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, ...rest) {
  if (request === 'electron') return SHIM;
  if (request === 'electron-log') return ELECTRON_LOG_MAIN;
  return originalResolve.call(this, request, ...rest);
};

const electron = require('./electron-shim');
const { WebSocketServer } = require('ws');

const ROOT = path.join(__dirname, '..');
// What this helper is, for the page (/__bind): its version, so the hosted UI
// can say when a newer one is out, and the channels it handles, so a page
// newer than the helper fails a call it can't make at once and plainly.
const HELPER_VERSION = require(path.join(ROOT, 'package.json')).version;
// The channel list, rebuilt only when a handler is added or removed.
let handledCache = { size: -1, list: [] };
function handledChannels() {
  const handlers = electron.__web.handlers;
  if (handlers.size !== handledCache.size) handledCache = { size: handlers.size, list: [...handlers.keys()] };
  return handledCache.list;
}
const BASE_PORT = Number(process.env.MAUSSIAN_PORT) || 43117;
const PORT_TRIES = 10;
const HELLO_TIMEOUT_MS = 2000;
const BIND_RESERVE_MS = 10000;
// A window someone asked for: closed if no tab shows up for it. Longer once a
// popup blocker stopped the tab, since the person then has to click a button.
const OPEN_WAIT_MS = 60000;
const BLOCKED_WAIT_MS = 10 * 60 * 1000;
// Before the hello, a socket may only say hello: a few hundred bytes. Anything
// bigger is dropped unparsed, and only a handful may wait at once.
const PRE_AUTH_MAX_BYTES = 4096;
const PRE_AUTH_MAX_SOCKETS = 8;

const argv = process.argv.slice(2);
const args = new Set(argv);

// The installed helper is started from whatever terminal ran `maussian start`
// or the installer, and a GH_TOKEN exported there would override gh's own
// accounts: every call would use that token and `gh auth switch` would refuse.
// The desktop app, started from the Dock, never sees one, so the installed
// helper drops it too and uses gh's accounts like the app. (`npm run web` from
// a checkout keeps it: a developer may have set it on purpose.)
// (The launcher, web/launcher/maussian, always passes --installed.) Said once,
// when it starts serving, not for one-shot commands like --status.
const droppedTokens = [];
if (args.has('--installed')) {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    if (process.env[name]) {
      droppedTokens.push(name);
      delete process.env[name];
    }
  }
}

// How to name a command in what this prints: the launcher's subcommands when
// installed, npm's flags from a checkout.
const LAUNCHER = !!process.env.MAUSSIAN_LAUNCHER;
function cmd(sub, arg = '') {
  const tail = arg ? ` ${arg}` : '';
  if (LAUNCHER) return `maussian ${sub}${tail}`;
  return sub === 'start' ? 'npm run web' : `npm run web -- --${sub}${tail}`;
}
const HOSTED = guards.hostedUi();
const HOSTED_ORIGINS = [HOSTED.origin];

function hostedLink(code, onPort) {
  return `${HOSTED.url}#pair=${code}&port=${onPort}`;
}

function openInBrowser(link) {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(opener, [link], () => {});
}

// The link carries a one-time pairing code (5 minutes, single use), so it's only
// printed when asked for (--no-open), to keep it out of terminal logs otherwise.
function announce(link, already) {
  const lead = already ? 'Maussian is already running on this computer.' : 'Maussian is running on this computer.';
  if (args.has('--background')) {
    console.log(`\n${lead}\n`);
  } else if (args.has('--no-open')) {
    console.log(`\n${lead}\nOpen: ${link}\n`);
  } else {
    console.log(`\n${lead} Opened it in your browser.\n`);
    openInBrowser(link);
  }
}

// ---- one Maussian: the desktop app's settings folder ---------------------------

// Resolved exactly as main/bootstrap/single-instance.js does for the desktop
// app, so both see the same projects, sessions and settings. Run from source
// it matches `npm start` (the -dev folder); --installed shares the installed
// app's folder instead.
function resolveUserData() {
  // Tests (test/web) point the helper at a throwaway folder.
  if (process.env.MAUSSIAN_WEB_USERDATA) return process.env.MAUSSIAN_WEB_USERDATA;
  const { legacyUserDataDir } = require(path.join(ROOT, 'main/bootstrap/single-instance'));
  const appData = electron.app.getPath('appData');
  const current = path.join(appData, 'Maussian');
  const dir = legacyUserDataDir(appData, current) || current;
  return args.has('--installed') ? dir : dir + '-dev';
}

const USER_DATA = resolveUserData();
electron.__web.setUserData(USER_DATA);
const instanceLock = require(path.join(ROOT, 'main/util/instance-lock'));
const pairing = require(path.join(ROOT, 'main/util/web-pairing'));

// ---- commands that only read or change the pairing files ---------------------
// They work whether or not a helper is running; a running one sees the file
// change and closes the tabs of any browser that's no longer paired.

function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Whether a helper answers on `port`, asked from a child process so this stays
// synchronous (the rest of startup follows these commands).
function helperAnswers(port) {
  const probe = `require('http').get({ host: '127.0.0.1', port: ${Number(port)}, path: '/', headers: { Host: '127.0.0.1:${Number(port)}' }, timeout: 1500 },`
    + ` (r) => process.exit(r.statusCode < 500 ? 0 : 1)).on('error', () => process.exit(1)).on('timeout', () => process.exit(1));`;
  const r = require('child_process').spawnSync(process.execPath, ['-e', probe], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 3000, stdio: 'ignore',
  });
  return r.status === 0;
}

if (args.has('--status')) {
  const holder = instanceLock.currentHolder(USER_DATA);
  const lines = ['', 'Maussian browser mode'];
  if (holder && holder.kind === 'web' && !Number.isInteger(holder.port)) {
    lines.push(`  Starting (pid ${holder.pid}), not listening yet`);
  } else if (holder && holder.kind === 'web') {
    lines.push(helperAnswers(holder.port)
      ? `  Running on http://127.0.0.1:${holder.port} (pid ${holder.pid})`
      : `  Its process is alive (pid ${holder.pid}) but nothing answers on port ${holder.port}`);
  } else if (holder && holder.kind === 'desktop') {
    lines.push(`  Not running: the desktop app has these settings open (pid ${holder.pid})`);
  } else {
    lines.push(`  Not running. Start it with \`${cmd('start')}\`.`);
  }
  lines.push(`  Settings: ${USER_DATA}`);
  const browsers = pairing.listBrowsers(USER_DATA);
  lines.push('', browsers.length ? `Paired browsers (${browsers.length}):` : `No paired browsers. \`${cmd('start')}\` pairs the one it opens.`);
  for (const b of browsers) {
    const used = b.lastSignIn ? `last signed in ${when(b.lastSignIn)}` : 'never signed in';
    lines.push(`  ${b.id.slice(0, 8)}  ${pairing.cleanLabel(b.label) || 'Unnamed browser'}  paired ${when(b.pairedAt)}, ${used}`);
  }
  if (browsers.length) {
    lines.push('', `  Forget one:  ${cmd('unpair', '<id>')}`, `  Forget all:  ${cmd('unpair-all')}`);
  }
  console.log(lines.join('\n') + '\n');
  process.exit(0);
}

if (args.has('--unpair')) {
  const value = argv[argv.indexOf('--unpair') + 1];
  // A following flag (`--unpair --no-open`) is not an id.
  const r = pairing.removeBrowser(USER_DATA, value && !value.startsWith('-') ? value : undefined);
  const why = {
    missing: `Say which browser: \`${cmd('unpair', '<id>')}\`, with an id from \`${cmd('status')}\`.`,
    'too-short': `Give at least the first 4 characters of its id (see \`${cmd('status')}\`).`,
    'not-found': `No paired browser has that id (see \`${cmd('status')}\`).`,
    ambiguous: 'More than one paired browser starts with that; give more of the id.',
  };
  if (r.error) {
    console.error(`\n${why[r.error]}\n`);
    process.exit(1);
  }
  console.log(`\nForgot ${pairing.cleanLabel(r.removed.label) || 'that browser'} (${r.removed.id.slice(0, 8)}). Its open tabs are signed out.\n`);
  process.exit(0);
}

// The panic button.
if (args.has('--unpair-all')) {
  const n = pairing.removeAllBrowsers(USER_DATA);
  console.log(`\nForgot ${n} paired browser${n === 1 ? '' : 's'}. Running \`${cmd('start')}\` pairs this one again.\n`);
  process.exit(0);
}

if (args.has('--stop')) {
  const holder = instanceLock.currentHolder(USER_DATA);
  if (!holder || holder.kind !== 'web') {
    console.log('\nMaussian isn’t running in the browser on this computer.\n');
    process.exit(0);
  }
  // The lock only says the pid is alive; a crash and a reused pid would make
  // that someone else's process, so check it's still a helper before signalling.
  // ps exits 1 for a pid that's gone; any other failure (no ps at all) leaves
  // it unknown, and then the live pid is stopped as before.
  let command = null;
  try {
    command = require('child_process').execFileSync('ps', ['-p', String(holder.pid), '-o', 'command='], { encoding: 'utf8' });
  } catch (err) {
    if (err.status === 1) command = '';
  }
  if (command !== null && !/web[\\/]helper\.js/.test(command)) {
    // Only the lock that named this pid: a helper starting meanwhile keeps its own.
    const now = instanceLock.readLock(USER_DATA);
    if (now && now.pid === holder.pid) instanceLock.discard(USER_DATA);
    console.log('\nMaussian isn’t running (its lock was left by a process that has ended).\n');
    process.exit(0);
  }
  // Waited for here, synchronously: everything after this line starts a helper.
  try { process.kill(holder.pid, 'SIGTERM'); } catch { /* already gone */ }
  const deadline = Date.now() + 10000;
  while (instanceLock.isProcessAlive(holder.pid) && Date.now() < deadline) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  const stopped = !instanceLock.isProcessAlive(holder.pid);
  console.log(stopped ? '\nStopped Maussian.\n' : `\nMaussian (pid ${holder.pid}) didn’t stop within 10 seconds.\n`);
  process.exit(stopped ? 0 : 1);
}

{
  const taken = instanceLock.acquire(USER_DATA, { kind: 'web' });
  if (!taken.ok) {
    const holder = taken.holder || {};
    if (holder.kind === 'web') {
      const link = args.has('--hosted') && Number.isInteger(holder.port)
        ? hostedLink(pairing.mintPairCode(USER_DATA), holder.port)
        : instanceLock.browserUrl(USER_DATA, holder);
      if (link) announce(link, true);
      else console.log('\nMaussian is already starting on this computer. Try again in a moment.\n');
      process.exit(0);
    }
    console.error('\nThe Maussian desktop app is running. It shares your projects and sessions with the '
      + 'browser version, so only one runs at a time. Quit the desktop app, then run this again.\n');
    process.exit(1);
  }
  process.on('exit', () => instanceLock.release(USER_DATA));
}

// ---- pairing and sessions ------------------------------------------------------

// Earlier builds kept a long-lived token here; browsers pair now.
fs.rmSync(path.join(USER_DATA, 'web-token'), { force: true });

const { SessionStore } = require('./sessions');
// Re-read on every check rather than cached by mtime: the file is tiny, and an
// unpair followed by a re-pair inside one mtime tick must not slip through.
const isPaired = (browserId) => !!pairing.findBrowser(USER_DATA, browserId);
const sessions = new SessionStore({ isPaired });

// Pairing attempts, all browsers together: a burst of bad codes gets 429.
const PAIR_ATTEMPTS_PER_MINUTE = 20;
let pairAttempts = [];
function pairAllowed() {
  const now = Date.now();
  pairAttempts = pairAttempts.filter((t) => now - t < 60000);
  if (pairAttempts.length >= PAIR_ATTEMPTS_PER_MINUTE) return false;
  pairAttempts.push(now);
  return true;
}

// ---- boot the desktop main process -----------------------------------------

// Settings that run something or send data out ask for an OK. Here `dialog` is
// answered by the page, so they ask in this terminal instead.
const confirmSensitive = require(path.join(ROOT, 'main/util/confirm-sensitive'));
confirmSensitive.setAsker(confirmSensitive.terminalAsker());

require(path.join(ROOT, 'main.js'));
const windowsState = require(path.join(ROOT, 'main/state/windows'));
const { BrowserWindow, ipcMain } = electron;
electron.__web.setOpenHook((win) => openTabFor(win));

// Folder browser for the in-page open dialog (web/bridge.js). Limited to the
// home folder: repos live there, and nothing else needs listing.
const HOME = fs.realpathSync.native(os.homedir());
function insideHome(p) {
  const rel = path.relative(HOME, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
ipcMain.handle('__web:list-dir', async (_event, dir) => {
  const target = await fs.promises.realpath(path.resolve(typeof dir === 'string' && dir ? dir : HOME));
  if (!insideHome(target)) throw new Error('Choose a folder inside your home folder');
  const entries = await fs.promises.readdir(target, { withFileTypes: true });
  const visible = entries.filter((e) => !e.name.startsWith('.'));
  return {
    path: target,
    parent: target === HOME ? null : path.dirname(target),
    sep: path.sep,
    dirs: visible.filter((e) => e.isDirectory()).map((e) => e.name).sort(),
    files: visible.filter((e) => e.isFile()).map((e) => e.name).sort(),
  };
});

// ---- wire encoding (Buffers survive as base64) ------------------------------

function encode(obj) {
  return JSON.stringify(obj, (_k, v) => {
    if (v && v.type === 'Buffer' && Array.isArray(v.data)) return { __b64: Buffer.from(v.data).toString('base64') };
    if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString('base64') };
    return v;
  });
}
function decode(text) {
  return JSON.parse(text, (_k, v) => (v && typeof v.__b64 === 'string' && Object.keys(v).length === 1
    ? Buffer.from(v.__b64, 'base64') : v));
}

// ---- windows <-> tabs -------------------------------------------------------

const reservedUntil = new Map(); // winId -> ms; a /__bind waiting for its socket
const closeTimers = new Map();   // winId -> timeout for an unbound secondary

// A reservation keeps other tabs off a window between /__bind and its socket.
// The tab it was made for asks by id (from its sessionStorage), and may take
// it back: a secondary window's page reloads once to add ?secondary=1.
function isFree(win, { ownReservation = false } = {}) {
  return win && !win.isDestroyed() && !win.webContents._socket
    && (ownReservation || !(reservedUntil.get(win.id) > Date.now()));
}

// A reload asks for the window it had; a new tab takes the main window if no
// tab holds it, else gets a secondary window like a desktop "New Window".
// `strict` is a tab opened for one particular window (a pop-out): it gets that
// window or nothing, never the main app in its place.
function pickWindow(wantId, strict) {
  const wanted = wantId ? BrowserWindow.fromId(Number(wantId)) : null;
  if (isFree(wanted, { ownReservation: true })) return wanted;
  if (strict) return null;
  const main = windowsState.getMainWindow();
  if (isFree(main)) return main;
  return windowsState.createWindow({ secondary: true });
}

function queryOf(win) {
  return win._query || '';
}

function pageOf(win) {
  return policy.pageFor(win._page);
}

// main/ opened a window (a pop-out, Preferences, New Window): ask the tab the
// person is using to open a tab for it, bound to that window. Popup blockers
// allow it because it follows their click within moments; if one blocks it
// anyway, bridge.js offers a button and says so ('open-blocked').
// A window /__bind just made for a new tab is reserved for that tab by the
// time this runs (loadFile defers the hook), so it never gets a second tab.
function openTabFor(win) {
  const page = pageOf(win);
  if (page == null) {
    console.warn(`[web] can't show a window that loads ${win._page}; it has no tab`);
    return;
  }
  const isMain = win === windowsState.getMainWindow();
  const reserved = reservedUntil.get(win.id) > Date.now();
  if (!policy.needsTab({ hasTab: !!win.webContents._socket, isMain, reserved, page })) return;
  const candidates = BrowserWindow.getAllWindows()
    .filter((w) => w !== win && w.webContents._socket)
    .map((w) => ({ id: w.id, lastActive: w._lastActive, win: w }));
  const focused = BrowserWindow.getFocusedWindow();
  const opener = policy.pickOpener(candidates, focused && focused.id);
  if (!opener) {
    console.log(`[web] a ${page} window opened with no tab to show it`);
    return;
  }
  opener.win.webContents.send('__web:open-window', {
    winId: win.id,
    path: `/renderer/${page}${queryOf(win)}`,
    title: win.getTitle(),
  });
  scheduleClose(win, OPEN_WAIT_MS); // nobody opened it: close it like an unused window
}

// The tab the person is using: dialogs and new tabs go to it. Set from real
// input in the page (bridge.js 'focus'), never from background calls.
function markActive(win) {
  win._lastActive = Date.now();
  electron.__web.setFocused(win);
}

function makeEvent(win) {
  return { sender: win.webContents, senderFrame: { url: win.webContents.getURL() }, frameId: 0, processId: 0, returnValue: undefined };
}

class TabSocket {
  constructor(ws) {
    this.ws = ws;
    this.pending = new Map();
    this.seq = 0;
    this.replayed = new Set(); // terminal channels already repainted for this tab
    this.unloading = false;    // the page said it's going away (pagehide)
    this.loadedSent = false;   // did-finish-load is emitted once per page
  }
  sendMessage(obj) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(encode(obj));
  }
  request(method, params) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sendMessage({ t: 'req', id, method, params });
    });
  }
  failPending() {
    for (const { reject } of this.pending.values()) reject(new Error('Tab disconnected'));
    this.pending.clear();
  }
}

function bindSocket(win, tab) {
  clearTimeout(closeTimers.get(win.id));
  closeTimers.delete(win.id);
  reservedUntil.delete(win.id);
  win.webContents._socket = tab;
  markActive(win); // a tab that just opened was opened by the person
  // Pop-outs and Preferences are titled by main/; the main page titles itself.
  if (pageOf(win) !== 'index.html') tab.sendMessage({ t: 'evt', ch: '__web:title', args: [win.getTitle()] });
  // 'did-finish-load' waits for the page's own 'loaded' message: main/ sends
  // on it (popout-init), and the page's listeners don't exist before then.
}

// A secondary window with no tab for a while is closed, like closing a desktop
// window. The main window outlives its tabs.
function scheduleClose(win, delayMs) {
  if (win === windowsState.getMainWindow()) return;
  clearTimeout(closeTimers.get(win.id));
  closeTimers.set(win.id, setTimeout(() => {
    closeTimers.delete(win.id);
    if (isFree(win)) win.destroy();
  }, delayMs));
}

function unbindSocket(win, tab) {
  if (win.webContents._socket !== tab) return;
  win.webContents._socket = null;
  scheduleClose(win, policy.graceFor(pageOf(win), tab.unloading));
}

// A fresh page builds empty terminals; repaint each from the window's recorded
// output the first time this tab subscribes to it. Sent before the subscribe
// reaches main/, so anything main/ flushes on subscribe lands after it, in
// order. Later subscribes from the same page (rewireTerminal) reuse the
// terminal that already shows it, so they get nothing.
// A window showing this terminal for the first time (a pop-out, a new window)
// has nothing recorded yet; it starts from the window that recorded it most
// recently, and only that one's buffer is joined.
function replayTerminal(win, tab, channel) {
  if (typeof channel !== 'string' || tab.replayed.has(channel)) return;
  tab.replayed.add(channel);
  let source = win;
  if (!win.webContents.replayAt(channel)) {
    let newest = 0;
    for (const other of BrowserWindow.getAllWindows()) {
      const at = other === win ? 0 : other.webContents.replayAt(channel);
      if (at > newest) { newest = at; source = other; }
    }
  }
  const text = source.webContents.replayText(channel);
  if (text) tab.sendMessage({ t: 'evt', ch: channel, args: [text] });
}

// A page that kept running through a dropped connection still has its
// terminals, but missed whatever they printed meanwhile, and won't subscribe
// again. Reset each one (ESC c) and repaint it from the recorded output.
function resyncTerminals(win, tab) {
  for (const channel of win.webContents.replayChannels()) {
    tab.replayed.add(channel);
    tab.sendMessage({ t: 'evt', ch: channel, args: ['\x1bc' + win.webContents.replayText(channel)] });
  }
}

async function dispatchInvoke(win, msg, tab) {
  try {
    const fn = electron.__web.handlers.get(msg.ch);
    if (!fn) throw new Error(`No handler registered for '${msg.ch}'`);
    const value = await fn(makeEvent(win), ...(msg.args || []));
    tab.sendMessage({ t: 'res', id: msg.id, ok: true, value });
  } catch (err) {
    tab.sendMessage({ t: 'res', id: msg.id, ok: false, error: String(err && err.message ? err.message : err) });
  }
}

// ipcRenderer.send(): a listener that throws must not reach the socket's
// 'message' handler, where it would crash the helper and every agent with it.
function dispatchSend(win, msg, tab) {
  if (typeof msg.ch !== 'string' || msg.ch === 'error') return;
  if (msg.ch === 'subscribe-terminal') replayTerminal(win, tab, msg.args && msg.args[0]);
  try {
    ipcMain.emit(msg.ch, makeEvent(win), ...(Array.isArray(msg.args) ? msg.args : []));
  } catch (err) {
    console.error(`[web] listener for '${msg.ch}' threw:`, err);
  }
}

// ---- http -------------------------------------------------------------------

const STATIC_ROOTS = [
  'renderer/',
  'web/bridge.js',
  'web/loading.js',
  'node_modules/@xterm/',
  'node_modules/dompurify/',
  'node_modules/highlight.js/',
  'node_modules/markdown-it/',
  'node_modules/monaco-editor/',
  'icon.png',
  'brand-mark.png',
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.map': 'application/json',
  '.ico': 'image/x-icon', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

let port = null; // set once listening; every check before then fails closed
const hostOk = (host) => port != null && guards.hostOk(host, port);
const originOk = (origin) => port != null && guards.originOk(origin, port, HOSTED_ORIGINS);

function send(res, status, body, type) {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.end(body);
}

function readBody(req, limit = 1 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      if (size > limit) return; // already refused; just drain the rest
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Body too large'), { tooLarge: true })); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function renderPage(page) {
  return pages.injectBridge(fs.readFileSync(path.join(ROOT, 'renderer', page), 'utf8'));
}

function renderPreload() {
  return pages.wrapPreload(fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8'));
}

async function handlePost(req, res, url) {
  if (!originOk(req.headers.origin)) return send(res, 401, 'Unauthorized');
  let body;
  try {
    body = decode(await readBody(req, 64 * 1024) || '{}');
  } catch (err) {
    return send(res, err && err.tooLarge ? 413 : 400, err && err.tooLarge ? 'Too large' : 'Bad request');
  }
  if (!body || typeof body !== 'object') return send(res, 400, 'Bad request');

  // Pairing: a one-time code from the helper's link registers the public half
  // of the page's WebCrypto key.
  if (url.pathname === '/__pair') {
    if (!pairAllowed()) return send(res, 429, 'Too many attempts');
    const r = pairing.pairBrowser(USER_DATA, body.code, body.publicKey, body.label);
    if (r.error === 'bad-key') return send(res, 400, 'Bad key');      // the code is still good
    if (r.error === 'full') return send(res, 409, 'Too many paired browsers'); // and here
    if (r.error) return send(res, 401, 'Unauthorized');
    return send(res, 200, encode({ browserId: r.browserId }), 'application/json');
  }

  // Signing in: a fresh challenge, signed with that key, buys a session ticket.
  if (url.pathname === '/__challenge') {
    if (!pairing.findBrowser(USER_DATA, body.browserId)) return send(res, 401, 'Unauthorized');
    const r = sessions.challengeFor(body.browserId);
    if (r.error) return send(res, 429, 'Too many attempts');
    return send(res, 200, encode({ challenge: r.challenge }), 'application/json');
  }
  if (url.pathname === '/__session') {
    const browser = pairing.findBrowser(USER_DATA, body.browserId);
    if (!browser) return send(res, 401, 'Unauthorized');
    const r = sessions.signIn(browser.id, body.challenge,
      () => pairing.verifyChallenge(browser.jwk, body.challenge, body.signature));
    if (r.error === 'limited') return send(res, 429, 'Too many attempts');
    if (r.error) return send(res, 401, 'Unauthorized');
    send(res, 200, encode({ ticket: r.ticket }), 'application/json');
    // After answering: it can wait on the pairing lock, and it's only bookkeeping.
    setImmediate(() => {
      try { pairing.touchBrowser(USER_DATA, browser.id); } catch (err) { console.warn('[web] sign-in not recorded:', err.message); }
    });
    return;
  }

  // Everything else needs a session.
  if (!sessions.browserFor(req.headers['x-maussian-ticket'])) return send(res, 401, 'Unauthorized');

  if (url.pathname === '/__bind') {
    // A tab opened for a particular window that's gone (closed, or it waited
    // too long behind a popup blocker) gets 410 and says so, rather than
    // showing the main app or a page that can't be served in its place.
    const win = pickWindow(body.winId, body.forWin === true);
    if (!win || pageOf(win) == null) return send(res, 410, 'Gone');
    reservedUntil.set(win.id, Date.now() + BIND_RESERVE_MS);
    // If its tab never connects, don't keep it forever.
    if (!win.webContents._socket) scheduleClose(win, BIND_RESERVE_MS + policy.GRACE_MS.closingWindow);
    return send(res, 200, encode({
      winId: win.id, page: pageOf(win), query: queryOf(win), platform: process.platform, home: HOME,
      version: HELPER_VERSION, handles: handledChannels(),
    }), 'application/json');
  }

  if (url.pathname === '/__sync') {
    const win = BrowserWindow.fromId(Number(body.winId));
    if (!win || !guards.SYNC_CHANNELS.has(body.ch)) return send(res, 400, 'Bad request');
    const event = makeEvent(win);
    try {
      ipcMain.emit(body.ch, event, ...(Array.isArray(body.args) ? body.args : []));
    } catch (err) {
      console.error(`[web] sync listener for '${body.ch}' threw:`, err);
      return send(res, 500, 'Sync handler failed');
    }
    return send(res, 200, encode({ value: event.returnValue }), 'application/json');
  }
  return send(res, 404, 'Not found');
}

function handleGet(req, res, url) {
  let rel = guards.decodePath(url.pathname);
  if (rel == null) return send(res, 400, 'Bad request');
  if (rel === '') {
    res.writeHead(302, { Location: '/renderer/index.html' });
    return res.end();
  }
  if (rel === 'favicon.ico') rel = 'icon.png';
  // The hosted UI's port probe; it reveals nothing but that it's Maussian.
  if (rel === '__hello') return send(res, 200, encode({ app: 'maussian' }), 'application/json');
  const page = rel.startsWith('renderer/') && rel.slice('renderer/'.length);
  if (page && policy.PAGES.has(page)) {
    // frame-ancestors only works as a header; the page's <meta> CSP can't set it.
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    return send(res, 200, renderPage(page), TYPES['.html']);
  }
  if (rel === 'web/preload.js') return send(res, 200, renderPreload(), TYPES['.js']);

  const real = guards.resolveStatic(ROOT, rel, STATIC_ROOTS);
  if (!real) return send(res, 404, 'Not found');
  fs.stat(real, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  try {
    if (!hostOk(req.headers.host)) return send(res, 403, 'Forbidden');
    const url = new URL(req.url, `http://${req.headers.host}`);
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      const pre = port != null && guards.corsHeaders(origin, HOSTED_ORIGINS, {
        preflight: true, privateNetwork: req.headers['access-control-request-private-network'] === 'true',
      });
      if (!pre) return send(res, 403, 'Forbidden');
      res.writeHead(204, pre);
      return res.end();
    }
    const cors = guards.corsHeaders(origin, HOSTED_ORIGINS);
    if (cors) for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    if (req.method === 'POST') {
      handlePost(req, res, url).catch((err) => {
        console.error('[web] POST failed:', err);
        send(res, 500, 'Internal error');
      });
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') return handleGet(req, res, url);
    return send(res, 405, 'Method not allowed');
  } catch (err) {
    // Any website can send requests here; a bad one gets a 400, not a crash.
    console.error('[web] bad request:', err.message);
    return send(res, 400, 'Bad request');
  }
});

// ---- websocket ----------------------------------------------------------------

let preAuthSockets = 0;

const wss = new WebSocketServer({
  server,
  path: '/__ws',
  maxPayload: 64 * 1024 * 1024,
  verifyClient: ({ origin, req }) => hostOk(req.headers.host) && originOk(origin),
});

// ws re-emits the HTTP server's errors here, and with no listener it would
// throw. Until we're listening, listen() handles them (a busy port moves on to
// the next one); after that they're logged.
wss.on('error', (err) => {
  if (server.listening) console.error('[web] server error:', err.message);
});

wss.on('connection', (ws) => {
  if (preAuthSockets >= PRE_AUTH_MAX_SOCKETS) return ws.close(1013, 'Busy');
  preAuthSockets++;
  let authed = false;
  const tab = new TabSocket(ws);
  ws.tab = tab;
  let win = null;
  const helloTimer = setTimeout(() => ws.close(4401, 'No hello'), HELLO_TIMEOUT_MS);

  ws.on('message', (data) => {
    if (!win && data.length > PRE_AUTH_MAX_BYTES) return ws.close(1009, 'Too big');
    let msg;
    try { msg = decode(data.toString()); } catch { return ws.close(4400, 'Bad message'); }
    if (!msg || typeof msg !== 'object') return ws.close(4400, 'Bad message');

    if (!win) {
      const browserId = msg.t === 'hello' ? sessions.browserFor(msg.ticket) : null;
      if (!browserId) return ws.close(4401, 'Unauthorized');
      tab.browserId = browserId;
      const wanted = BrowserWindow.fromId(Number(msg.winId));
      if (!wanted || wanted.isDestroyed() || (wanted.webContents._socket && wanted.webContents._socket !== tab)) {
        return ws.close(4409, 'Window unavailable');
      }
      clearTimeout(helloTimer);
      authed = true;
      preAuthSockets--;
      win = wanted;
      bindSocket(win, tab);
      tab.sendMessage({ t: 'welcome', winId: win.id });
      if (msg.resume === true) resyncTerminals(win, tab);
      return;
    }

    switch (msg.t) {
      case 'invoke': dispatchInvoke(win, msg, tab); break;
      case 'send': dispatchSend(win, msg, tab); break;
      case 'res': {
        const p = tab.pending.get(msg.id);
        if (p) { tab.pending.delete(msg.id); (msg.ok ? p.resolve(msg.value) : p.reject(new Error(msg.error))); }
        break;
      }
      case 'focus': markActive(win); break;
      case 'unloading': tab.unloading = true; break;
      // Once per page, however often a page (or a raw socket) says it.
      case 'loaded':
        if (!tab.loadedSent) { tab.loadedSent = true; win.webContents.emit('did-finish-load'); }
        break;
      // A popup blocker stopped a tab for this window; the person now has to
      // click the page's button, so give them longer before it closes.
      case 'open-blocked': {
        const target = BrowserWindow.fromId(Number(msg.winId));
        if (target && target !== win && !target.webContents._socket) scheduleClose(target, BLOCKED_WAIT_MS);
        break;
      }
      default: break;
    }
  });

  ws.on('close', () => {
    clearTimeout(helloTimer);
    if (!authed) preAuthSockets--;
    tab.failPending();
    if (win) unbindSocket(win, tab);
  });
});

// ---- start / stop -------------------------------------------------------------

function onListening() {
  for (const name of droppedTokens) console.log(`[web] Ignoring ${name} from the environment; Maussian uses gh's own accounts.`);
  // The desktop app and a second `npm run web` find us through the lock.
  instanceLock.update(USER_DATA, { port });
  electron.__web.markReady();
  const code = pairing.mintPairCode(USER_DATA);
  announce(args.has('--hosted') ? hostedLink(code, port) : `http://127.0.0.1:${port}/renderer/index.html#pair=${code}`, false);
}

// Another program may own the default port; the lock file records the one we
// got, which is how the desktop app and a second start find us.
function listen(attempt) {
  const candidate = BASE_PORT + attempt;
  const onError = (err) => {
    server.removeListener('listening', onListeningOnce);
    if (err.code === 'EADDRINUSE' && attempt + 1 < PORT_TRIES) return listen(attempt + 1);
    console.error('[web] could not listen:', err.message);
    process.exit(1);
  };
  const onListeningOnce = () => {
    server.removeListener('error', onError);
    port = candidate;
    onListening();
  };
  server.once('error', onError);
  server.once('listening', onListeningOnce);
  server.listen(candidate, '127.0.0.1');
}

// --unpair-all from another terminal: tabs signed in by a browser that's no
// longer paired are closed, not just refused next time. Expired challenges and
// idle sessions are dropped on the same beat.
setInterval(() => {
  const ids = new Set(pairing.listBrowsers(USER_DATA).map((b) => b.id));
  for (const ws of wss.clients) {
    if (ws.tab && ws.tab.browserId && !ids.has(ws.tab.browserId)) ws.close(4401, 'Unpaired');
  }
  sessions.prune();
}, 2000).unref();

// app-events' before-quit handler cancels the first quit, awaits the session
// save, then quits again; only that second quit exits (see electron-shim's
// app.quit). The timer is the backstop if the save hangs.
function stop() {
  if (electron.app._stopping) return;
  electron.app._stopping = true;
  setTimeout(() => process.exit(0), 5000).unref();
  const evt = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  electron.app.emit('before-quit', evt);
  if (!evt.defaultPrevented) electron.app.quit();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

listen(0);
