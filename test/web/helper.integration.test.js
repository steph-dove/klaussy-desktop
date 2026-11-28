// Integration test for the browser-mode helper: starts a real one (under
// Electron's Node, as `npm run web` does) against a throwaway settings folder
// and home, then checks every way in is refused unless a paired browser signed
// in, and that the helper survives the attempts.
//
//   npm run test:web
//
// Needs the repo's node_modules with node-pty rebuilt for Electron (`npm ci`
// and `npm run rebuild`), so it isn't part of `npm test`.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..', '..');
const START = path.join(ROOT, 'web', 'start.js');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-userdata-'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-home-'));
const env = {
  ...process.env,
  MAUSSIAN_WEB_USERDATA: userData,
  MAUSSIAN_PORT: String(45000 + Math.floor(Math.random() * 10000)),
  HOME: home,
  USERPROFILE: home,
  KLAUSSY_E2E: '1', // no first-run installs or CLI checks
};

let helper;
let port;
let origin;
let firstCode;

function run(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [START, '--no-open', ...args], { env, cwd: ROOT });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => resolve({ code, out }));
  });
}

const linkCode = (text) => {
  const m = /Open: http:\/\/127\.0\.0\.1:(\d+)\/renderer\/index\.html#pair=([A-Za-z0-9_-]{43})/.exec(text);
  return m ? { port: Number(m[1]), code: m[2] } : null;
};

test.before(async () => {
  helper = spawn(process.execPath, [START, '--no-open'], { env, cwd: ROOT });
  let out = '';
  const found = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`helper didn't start:\n${out}`)), 60000);
    const onData = (d) => {
      out += d;
      const l = linkCode(out);
      if (l) { clearTimeout(timer); resolve(l); }
    };
    helper.stdout.on('data', onData);
    helper.stderr.on('data', (d) => { out += d; });
    helper.on('exit', (code) => { clearTimeout(timer); reject(new Error(`helper exited ${code}:\n${out}`)); });
  });
  port = found.port;
  firstCode = found.code;
  origin = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (helper && helper.exitCode == null) {
    helper.removeAllListeners('exit');
    const exited = new Promise((r) => helper.on('exit', r));
    helper.kill('SIGTERM');
    await exited;
  }
  fs.rmSync(userData, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

// ---- tiny clients ------------------------------------------------------------

function request(method, reqPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path: reqPath,
      headers: { Host: `127.0.0.1:${port}`, ...headers },
    }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const post = (p, body, headers = {}) => request('POST', p, { body, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers } });
const json = (r) => JSON.parse(r.body);

// wsOrigin null sends no Origin header at all.
function socket({ wsOrigin = origin, host, send } = {}) {
  return new Promise((resolve) => {
    const headers = host ? { Host: host } : {};
    const opts = wsOrigin === null ? { headers } : { origin: wsOrigin, headers };
    const ws = new WebSocket(`ws://127.0.0.1:${port}/__ws`, opts);
    const done = (r) => { resolve(r); try { ws.terminate(); } catch {} };
    ws.on('unexpected-response', (_q, res) => done({ refusedAt: 'upgrade', status: res.statusCode }));
    ws.on('open', () => { if (send) ws.send(typeof send === 'string' ? send : JSON.stringify(send)); });
    ws.on('message', (d) => done({ message: JSON.parse(String(d)) }));
    ws.on('close', (code) => done({ closed: code }));
    ws.on('error', () => {});
    setTimeout(() => done({ timeout: true }), 5000);
  });
}

// A browser: a P-256 key, as WebCrypto makes one, that can pair and sign in.
function newBrowser() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicKey: publicKey.export({ format: 'jwk' }),
    sign: (text) => crypto.sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
  };
}

async function signIn(browser, browserId) {
  const { challenge } = json(await post('/__challenge', { browserId }));
  const r = await post('/__session', { browserId, challenge, signature: browser.sign(challenge) });
  assert.equal(r.status, 200);
  return json(r).ticket;
}

// ---- HTTP ------------------------------------------------------------------------

test('a request naming another host is refused (DNS rebinding)', async () => {
  assert.equal((await request('GET', '/renderer/index.html', { headers: { Host: `evil.example:${port}` } })).status, 403);
});

test('the helper serves the tab icon its pages link, as a PNG', async () => {
  const page = await request('GET', '/renderer/index.html');
  const href = /<link rel="icon"[^>]*href="([^"]+)"/.exec(page.body);
  assert.ok(href, 'the page links an icon');
  const icon = await request('GET', `/renderer/${href[1]}`);
  assert.equal(icon.status, 200);
  assert.equal(icon.headers['content-type'], 'image/png');
});

test('malformed paths get a 400 and traversal a 404, and the helper stays up', async () => {
  assert.equal((await request('GET', '/%zz')).status, 400);
  assert.equal((await request('GET', '/renderer/%00.js')).status, 400);
  assert.equal((await request('GET', '/renderer/../main.js')).status, 404);
  assert.equal((await request('GET', '/renderer/index.html')).status, 200);
  assert.equal(helper.exitCode, null);
});

test('binding needs an allowed Origin and a session', async () => {
  assert.equal((await request('POST', '/__bind', { body: '{}' })).status, 401); // no Origin
  assert.equal((await post('/__bind', {}, { Origin: 'https://evil.example' })).status, 401);
  assert.equal((await post('/__bind', {})).status, 401); // no ticket
  assert.equal((await post('/__bind', {}, { 'X-Maussian-Ticket': 'x'.repeat(43) })).status, 401);
});

// ---- pairing and signing in ---------------------------------------------------------

test('pairing: a wrong code fails, the link’s code works once', async () => {
  const b = newBrowser();
  assert.equal((await post('/__pair', { code: 'x'.repeat(43), publicKey: b.publicKey })).status, 401);
  const ok = await post('/__pair', { code: firstCode, publicKey: b.publicKey, label: 'test' });
  assert.equal(ok.status, 200);
  assert.match(json(ok).browserId, /^[0-9a-f]{32}$/);
  assert.equal((await post('/__pair', { code: firstCode, publicKey: newBrowser().publicKey })).status, 401);
});

test('a bad key or an oversized request leaves the code unspent', async () => {
  const code = linkCode((await run([])).out).code;
  const bad = { ...newBrowser().publicKey, crv: 'P-384' };
  assert.equal((await post('/__pair', { code, publicKey: bad })).status, 400);
  assert.equal((await post('/__pair', { code, publicKey: newBrowser().publicKey, label: 'x'.repeat(70 * 1024) })).status, 413);
  assert.equal((await post('/__pair', { code, publicKey: newBrowser().publicKey })).status, 200);
});

test('a second `npm run web` hands out a fresh pairing code for the running helper', async () => {
  const { out } = await run([]);
  const l = linkCode(out);
  assert.ok(l, out);
  assert.equal(l.port, port);
  assert.equal((await post('/__pair', { code: l.code, publicKey: newBrowser().publicKey })).status, 200);
});

test('signing in: only the paired key’s signature on a fresh challenge gets a ticket', async () => {
  const b = newBrowser();
  const code = linkCode((await run([])).out).code;
  const { browserId } = json(await post('/__pair', { code, publicKey: b.publicKey }));

  assert.equal((await post('/__challenge', { browserId: 'f'.repeat(32) })).status, 401); // unknown browser

  const { challenge } = json(await post('/__challenge', { browserId }));
  const forged = newBrowser().sign(challenge);
  assert.equal((await post('/__session', { browserId, challenge, signature: forged })).status, 401);
  // A challenge is spent by any attempt, so the forgery can't be retried with it.
  assert.equal((await post('/__session', { browserId, challenge, signature: b.sign(challenge) })).status, 401);

  // A challenge issued to one browser can't sign in another, even with that
  // other browser's own valid signature.
  const other = newBrowser();
  const otherId = json(await post('/__pair', { code: linkCode((await run([])).out).code, publicKey: other.publicKey })).browserId;
  const borrowed = json(await post('/__challenge', { browserId })).challenge;
  assert.equal((await post('/__session', { browserId: otherId, challenge: borrowed, signature: other.sign(borrowed) })).status, 401);

  const ticket = await signIn(b, browserId);
  const bind = await post('/__bind', {}, { 'X-Maussian-Ticket': ticket });
  assert.equal(bind.status, 200);
  const { winId } = json(bind);

  // /__sync answers the one channel the preload needs, nothing else.
  assert.equal((await post('/__sync', { winId, ch: 'subscribe-terminal', args: ['x'] }, { 'X-Maussian-Ticket': ticket })).status, 400);
  assert.equal((await post('/__sync', { winId, ch: 'get-providers-sync' }, { 'X-Maussian-Ticket': ticket })).status, 200);
});

// ---- the hosted UI (desktop.maussian.ai) ----------------------------------------------------

// From the helper's own default, so a move of the hosted UI touches one place.
const { HOSTED_UI } = require('../../web/guards');
const HOSTED = new URL(HOSTED_UI).origin;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

test('the hosted UI gets CORS and the local network preflight; other sites get neither', async () => {
  const pre = await request('OPTIONS', '/__pair', { headers: {
    Origin: HOSTED, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true',
  } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers['access-control-allow-origin'], HOSTED);
  assert.equal(pre.headers['access-control-allow-private-network'], 'true');
  assert.match(pre.headers['access-control-allow-headers'], /X-Maussian-Ticket/);
  assert.equal((await request('OPTIONS', '/__pair', { headers: { Origin: 'https://evil.example' } })).status, 403);
  const plain = await request('OPTIONS', '/__bind', { headers: { Origin: HOSTED, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(plain.status, 204);
  assert.equal(plain.headers['access-control-allow-private-network'], undefined); // only when asked
  // The hosted origin doesn't excuse a rebinding Host.
  assert.equal((await request('POST', '/__pair', { body: '{}', headers: { Origin: HOSTED, Host: `evil.example:${port}` } })).status, 403);

  const hello = await request('GET', '/__hello', { headers: { Origin: HOSTED } });
  assert.deepEqual(json(hello), { app: 'maussian' });
  assert.equal(hello.headers['access-control-allow-origin'], HOSTED);
  const evil = await request('GET', '/__hello', { headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.headers['access-control-allow-origin'], undefined);
});

test('the old hosted origin, app.maussian.ai, is refused: it becomes the account app’s host', async () => {
  const old = 'https://app.maussian.ai';
  assert.equal((await request('OPTIONS', '/__pair', { headers: { Origin: old, 'Access-Control-Request-Method': 'POST' } })).status, 403);
  assert.equal((await post('/__pair', { code: 'x'.repeat(43), publicKey: newBrowser().publicKey }, { Origin: old })).status, 401);
  assert.equal((await socket({ wsOrigin: old })).status, 401);
});

test('`--hosted` links the hosted UI with the port, and it pairs, signs in and opens the socket', async () => {
  const { out } = await run(['--hosted']);
  const m = new RegExp(`Open: ${escapeRe(HOSTED_UI)}#pair=([A-Za-z0-9_-]{43})&port=(\\d+)`).exec(out);
  assert.ok(m, out);
  assert.equal(Number(m[2]), port);
  const b = newBrowser();
  const as = { Origin: HOSTED };
  const paired = await post('/__pair', { code: m[1], publicKey: b.publicKey }, as);
  assert.equal(paired.status, 200);
  assert.equal(paired.headers['access-control-allow-origin'], HOSTED);
  const { browserId } = json(paired);
  const { challenge } = json(await post('/__challenge', { browserId }, as));
  const { ticket } = json(await post('/__session', { browserId, challenge, signature: b.sign(challenge) }, as));
  assert.equal((await post('/__bind', {}, { ...as, 'X-Maussian-Ticket': ticket })).status, 200);
  // Past the upgrade: the socket then wants a hello like any other.
  assert.equal((await socket({ wsOrigin: HOSTED })).closed, 4401);
});

test('/__bind says which helper this is: its version and the channels it handles', async () => {
  const b = newBrowser();
  const code = linkCode((await run([])).out).code;
  const { browserId } = json(await post('/__pair', { code, publicKey: b.publicKey }));
  const ticket = await signIn(b, browserId);
  const bound = json(await post('/__bind', {}, { 'X-Maussian-Ticket': ticket }));
  assert.equal(bound.version, require('../../package.json').version);
  for (const ch of ['check-dependencies', 'check-dependencies-quick', 'agent-login-terminal', 'install-requirements']) {
    assert.ok(bound.handles.includes(ch), ch);
  }
});

// ---- the socket ---------------------------------------------------------------------

test('the socket refuses every way in without a session', async () => {
  assert.equal((await socket({ wsOrigin: 'https://evil.example' })).status, 401);
  assert.equal((await socket({ wsOrigin: null })).status, 401);
  assert.equal((await socket({ host: `evil.example:${port}` })).status, 401);
  assert.equal((await socket({})).closed, 4401); // no hello
  assert.equal((await socket({ send: { t: 'hello', ticket: 'x'.repeat(43), winId: 1 } })).closed, 4401);
  assert.equal((await socket({ send: { t: 'invoke', id: 1, ch: 'list-tasks', args: [] } })).closed, 4401);
  assert.equal((await socket({ send: 'x'.repeat(5000) })).closed, 1009); // too big before hello
});

// A tab signed in by a freshly paired browser; resolves with the open socket.
async function signedInTab(label = 'Test browser') {
  const b = newBrowser();
  const code = linkCode((await run([])).out).code;
  const { browserId } = json(await post('/__pair', { code, publicKey: b.publicKey, label }));
  const ticket = await signIn(b, browserId);
  const { winId } = json(await post('/__bind', {}, { 'X-Maussian-Ticket': ticket }));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/__ws`, { origin });
  await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', ticket, winId })));
    ws.on('message', resolve);
    ws.on('close', (c) => reject(new Error(`closed ${c}`)));
  });
  const closed = Promise.race([
    new Promise((resolve) => ws.on('close', resolve)),
    new Promise((resolve) => setTimeout(() => resolve('still open'), 8000)),
  ]);
  return { browserId, ticket, ws, closed };
}

test('--status shows the helper and paired browsers; --unpair signs out just one', async () => {
  const keep = await signedInTab();
  // A label trying to forge a row: --status must print it on one line.
  const drop = await signedInTab('Test browser\n  ffffffff  Forged row\u001b[2J');

  const status = (await run(['--status'])).out;
  assert.match(status, new RegExp(`Running on http://127\\.0\\.0\\.1:${port}`));
  const row = status.split('\n').find((l) => l.includes(drop.browserId.slice(0, 8)));
  assert.ok(row && row.includes('Test browser') && row.includes('last signed in'), status);
  assert.ok(!status.split('\n').some((l) => /^\s+ffffffff\b/.test(l)), 'no forged row');
  assert.ok(!status.includes('\u001b'), 'no escape sequences');

  const r = await run(['--unpair', drop.browserId.slice(0, 8)]);
  assert.match(r.out, /Forgot Test browser/);
  assert.equal(await drop.closed, 4401);
  assert.equal((await post('/__bind', {}, { 'X-Maussian-Ticket': drop.ticket })).status, 401);
  // The other browser's tab and ticket are untouched, a full sweep later too.
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(keep.ws.readyState, WebSocket.OPEN);
  assert.equal((await post('/__bind', {}, { 'X-Maussian-Ticket': keep.ticket })).status, 200);
  keep.ws.close();

  for (const [args, said] of [
    [['--unpair', 'zz'], /at least the first 4 characters/],
    [['--unpair', 'ffffffff'], /No paired browser has that id/],
    [['--unpair'], /Say which browser/],
    [['--unpair', '--no-open'], /Say which browser/],
  ]) {
    const r2 = await run(args);
    assert.equal(r2.code, 1, args.join(' '));
    assert.match(r2.out, said);
  }
});

// Unpairs every browser, so it runs after every test that pairs one.
test('a signed-in tab gets in, and --unpair-all throws it out', async () => {
  const b = newBrowser();
  const code = linkCode((await run([])).out).code;
  const { browserId } = json(await post('/__pair', { code, publicKey: b.publicKey }));
  const ticket = await signIn(b, browserId);
  const { winId } = json(await post('/__bind', {}, { 'X-Maussian-Ticket': ticket }));

  const ws = new WebSocket(`ws://127.0.0.1:${port}/__ws`, { origin });
  const welcome = await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', ticket, winId })));
    ws.on('message', (d) => resolve(JSON.parse(String(d))));
    ws.on('close', (c) => reject(new Error(`closed ${c}`)));
  });
  assert.equal(welcome.t, 'welcome');

  // The helper sweeps every 2 s; give it a few rounds, then fail rather than hang.
  const closed = Promise.race([
    new Promise((resolve) => ws.on('close', resolve)),
    new Promise((resolve) => setTimeout(() => resolve('still open after 8 s'), 8000)),
  ]);
  const unpair = await run(['--unpair-all']);
  assert.match(unpair.out, /Forgot \d+ paired browsers?/);
  assert.equal(await closed, 4401);
  assert.equal((await post('/__bind', {}, { 'X-Maussian-Ticket': ticket })).status, 401);
  assert.equal((await post('/__challenge', { browserId })).status, 401);
});

test('the helper is still running after all of it', () => {
  assert.equal(helper.exitCode, null);
});

test('--background never prints or opens a pairing link', async () => {
  const { code, out } = await run(['--background']);
  assert.equal(code, 0);
  assert.match(out, /already running/);
  assert.ok(!/pair=/.test(out), out);
});

test('--stop stops the running helper, and says so when there is none', async () => {
  const exited = new Promise((r) => helper.once('exit', r));
  const { code, out } = await run(['--stop']);
  assert.equal(code, 0, out);
  assert.match(out, /Stopped Maussian/);
  await exited;
  assert.match((await run(['--stop'])).out, /isn’t running/);
});

// These write the lock themselves, so they run after the helper has stopped.
test('--stop leaves alone a live process that isn’t a helper, and clears the lock naming it', async () => {
  const other = spawn('sleep', ['30']);
  try {
    const { LOCK_FILE } = require('../../main/util/instance-lock');
    const lock = path.join(userData, LOCK_FILE);
    fs.writeFileSync(lock, JSON.stringify({ kind: 'web', pid: other.pid, port: 1 }));
    const { code, out } = await run(['--stop']);
    assert.equal(code, 0, out);
    assert.match(out, /isn’t running/);
    assert.equal(other.exitCode, null);
    assert.equal(other.signalCode, null);
    assert.ok(!fs.existsSync(lock));
  } finally {
    other.kill();
  }
});

test('--stop with no ps to check by stops the live pid, as before the check', async () => {
  const other = spawn('sleep', ['30']);
  const exited = new Promise((r) => other.once('exit', (code, signal) => r(signal)));
  try {
    const { LOCK_FILE } = require('../../main/util/instance-lock');
    fs.writeFileSync(path.join(userData, LOCK_FILE), JSON.stringify({ kind: 'web', pid: other.pid, port: 1 }));
    const out = await new Promise((resolve) => {
      const p = spawn(process.execPath, [START, '--stop'], { env: { ...env, PATH: '/nonexistent' }, cwd: ROOT });
      let text = '';
      p.stdout.on('data', (d) => { text += d; });
      p.stderr.on('data', (d) => { text += d; });
      p.on('exit', (code) => resolve({ code, text }));
    });
    assert.equal(out.code, 0, out.text);
    assert.match(out.text, /Stopped Maussian/);
    assert.equal(await exited, 'SIGTERM');
  } finally {
    other.kill();
  }
});

test('another program on the first port: it takes the next one instead of crashing', async () => {
  const blocker = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => blocker.once('listening', r));
  const busy = blocker.address().port;
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-busy-'));
  const p = spawn(process.execPath, [START, '--no-open'], { env: { ...env, MAUSSIAN_WEB_USERDATA: ud, MAUSSIAN_PORT: String(busy) }, cwd: ROOT });
  try {
    let out = '';
    const link = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no link:\n${out}`)), 60000);
      const onData = (d) => {
        out += d;
        const found = linkCode(out);
        if (found) { clearTimeout(timer); resolve(found); }
      };
      p.stdout.on('data', onData);
      p.stderr.on('data', onData);
      p.on('exit', (code) => { clearTimeout(timer); reject(new Error(`exited ${code}:\n${out}`)); });
    });
    // Before the fix it died on the busy port and never printed a link.
    assert.equal(link.port, busy + 1);
    assert.equal(p.exitCode, null, 'still running');
  } finally {
    const exited = p.exitCode === null ? new Promise((r) => p.once('exit', r)) : Promise.resolve();
    p.kill();
    await exited;
    blocker.close();
    fs.rmSync(ud, { recursive: true, force: true });
  }
});

test('the installed helper drops a GH_TOKEN from where it was started; a checkout keeps it', async () => {
  const start = (extra, flags) => new Promise((resolve, reject) => {
    const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-ghtoken-'));
    const p = spawn(process.execPath, [START, '--no-open', ...flags], {
      env: { ...env, MAUSSIAN_WEB_USERDATA: ud, MAUSSIAN_PORT: String(46000 + Math.floor(Math.random() * 9000)), ...extra }, cwd: ROOT,
    });
    let out = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error(`no link:\n${out}`)); }, 60000);
    const onData = (d) => {
      out += d;
      if (/Open: /.test(out)) {
        clearTimeout(timer);
        p.once('exit', () => { fs.rmSync(ud, { recursive: true, force: true }); resolve(out); });
        p.kill();
      }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
  });
  assert.match(await start({ GH_TOKEN: 'ghp_test_not_real' }, ['--installed']), /Ignoring GH_TOKEN from the environment/);
  assert.doesNotMatch(await start({ GH_TOKEN: 'ghp_test_not_real' }, []), /Ignoring GH_TOKEN/);
});
