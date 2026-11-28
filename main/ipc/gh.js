// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// GitHub CLI surface: account list/switch/detect, CI status and logs,
// dependency probe, and the scheme-restricted external URL opener.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { ipcMain, shell, BrowserWindow } = require('electron');
const { loadConfig, saveConfig } = require('../util/config');
const { ghExec, clearGhTokenCache, execFileP, openInMacTerminal } = require('../util/exec');
const { reconcileOutage, clearOutageProbeCache } = require('../util/gh-outage');
const { allProviders, getProvider, binFor, installCommandFor, authMetaFor } = require('../state/ai-providers');
const { discoverReposOnDisk } = require('./repo');
const { resolveAgentBin } = require('../util/agent-bin');
const { parseGhDeviceCode, ghWantsUserToOpenBrowser } = require('../util/gh-device-code');
const { gitBinToProbe, gitInstallCommand } = require('../util/git-check');
const { envTokenVar } = require('../util/gh-error');

// Parse `gh auth status` output into structured account records.
//
// gh exits 1 if *any* account has a bad token, even when others are fine —
// so we always parse from both stdout and stderr and never trust the exit
// code to mean "no accounts." Output looks like:
//
//   github.com
//     ✓ Logged in to github.com account stephanie913 (keyring)
//       - Active account: true
//     X Failed to log in to github.com account steph-dove (keyring)
//       - Active account: false
//       - The token in keyring is invalid.
//
// Returns [{ username, active, valid, reason }].
function parseGhAuthStatus(text) {
  const accounts = [];
  if (!text) return accounts;
  let pending = null;
  const flush = () => { if (pending) { accounts.push(pending); pending = null; } };
  for (const raw of text.split('\n')) {
    const m = raw.match(/account\s+([^\s]+)/);
    if (m) {
      flush();
      // "✓ Logged in" → valid; "X Failed to log in" → invalid. Default to
      // valid because some gh versions phrase the success line without ✓.
      const valid = !/Failed to log in/i.test(raw);
      pending = { username: m[1], active: false, valid, reason: null };
      continue;
    }
    if (!pending) continue;
    if (/Active account:\s*true/.test(raw)) pending.active = true;
    if (/token .* is invalid/i.test(raw) || /token in keyring is invalid/i.test(raw)) {
      pending.valid = false;
      pending.reason = 'Token is invalid';
    } else if (/token .* expired/i.test(raw)) {
      pending.valid = false;
      pending.reason = 'Token expired';
    }
  }
  flush();
  return accounts;
}

// Run `gh auth status` and return parsed accounts regardless of exit code.
// On a non-zero exit, gh still prints the account list — we just have to
// pull it from err.stdout/err.stderr instead of letting the throw discard it.
function readGhAccounts() {
  try {
    const out = execFileSync('gh', ['auth', 'status'], {
      stdio: 'pipe', timeout: 5000,
    }).toString();
    return { accounts: parseGhAuthStatus(out), error: null };
  } catch (err) {
    const merged = [
      err.stdout ? err.stdout.toString() : '',
      err.stderr ? err.stderr.toString() : '',
    ].join('\n');
    const accounts = parseGhAuthStatus(merged);
    // If we recovered any accounts, the partial parse is the answer; only
    // surface the raw error when gh truly produced nothing parseable (e.g.
    // gh not installed, no accounts at all).
    if (accounts.length > 0) return { accounts, error: null };
    return { accounts: [], error: (err.stderr ? err.stderr.toString() : err.message).trim() };
  }
}

// readGhAccounts() plus the outage tiebreaker — see util/gh-outage.js. Prefer
// this over the bare sync readGhAccounts() anywhere the verdict gates the user
// out of the app, since gh reports a REST outage as an invalid token.
async function readGhAccountsChecked() {
  const result = readGhAccounts();
  await reconcileOutage(result.accounts);
  return result;
}

// Open URL in default browser. Scheme-restricted: a compromised renderer (or
// xterm's WebLinksAddon auto-detecting a file:// / javascript: / smb: token in
// the PTY stream) must not be able to hand an arbitrary URI to the OS opener.
const OPEN_EXTERNAL_ALLOWED_SCHEMES = new Set(['http:', 'https:', 'mailto:']);
ipcMain.handle('open-external', (_event, { url }) => {
  if (typeof url !== 'string') return { error: 'url must be a string' };
  let parsed;
  try { parsed = new URL(url); } catch { return { error: 'invalid URL' }; }
  if (!OPEN_EXTERNAL_ALLOWED_SCHEMES.has(parsed.protocol)) {
    return { error: `blocked scheme: ${parsed.protocol}` };
  }
  shell.openExternal(parsed.toString());
  return { ok: true };
});

// List authed accounts with per-account validity. One bad token must NOT
// hide the other accounts — see readGhAccounts() for the recovery path.
// envToken: GH_TOKEN or GITHUB_TOKEN when one is set in this process, which
// overrides every account below (and makes `gh auth switch` refuse).
ipcMain.handle('gh-list-accounts', async () => withEnvToken(await readGhAccountsChecked()));
function withEnvToken(result) { return { ...result, envToken: envTokenVar() }; }

ipcMain.handle('gh-switch-account', async (_event, { username }) => {
  if (!username) return { error: 'Missing username' };
  // Refuse to switch into an account whose token gh has already flagged
  // invalid — `gh auth switch` succeeds in that case but every downstream
  // call then fails cryptically. Caller should route to the login flow.
  const { accounts } = await readGhAccountsChecked();
  const target = accounts.find((a) => a.username === username);
  if (target && !target.valid) {
    // Drop cached owner→token entries — caller will re-auth and the next
    // gh call must read the fresh token, not whatever was cached for this
    // user when its token was still believed valid.
    clearGhTokenCache();
    clearOutageProbeCache();
    return { error: 'invalid-token', needsLogin: true, username };
  }
  try {
    execFileSync('gh', ['auth', 'switch', '-u', username], { stdio: 'pipe', timeout: 5000 });
    clearGhTokenCache();
    clearOutageProbeCache();
    return { ok: true };
  } catch (err) {
    return { error: (err.stderr ? err.stderr.toString() : err.message).trim() };
  }
});

// In-app gh login (device flow). Spawns `gh auth login --web`, parses the
// one-time code out of gh's stderr, and streams events to the calling
// window so the renderer can show the code in a modal and detect success
// without forcing the user out to a terminal.
//
// We deliberately route through gh rather than implementing OAuth device
// flow ourselves: gh writes the resulting token to the OS keyring with
// the right scopes and host metadata, which is what every other code path
// in this app expects.
let activeLoginChild = null;
const GH_HOSTNAME_RE = /^[A-Za-z0-9.-]+(:\d+)?$/;

function killActiveLogin() {
  if (!activeLoginChild) return;
  try { activeLoginChild.kill(); } catch { /* already exited */ }
  activeLoginChild = null;
}

ipcMain.handle('gh-login-start', async (event, opts) => {
  killActiveLogin();
  const hostname = (opts && opts.hostname) || 'github.com';
  if (!GH_HOSTNAME_RE.test(hostname)) return { error: 'Invalid hostname.' };
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return { error: 'no window' };
  const send = (type, payload) => {
    if (win.isDestroyed()) return;
    win.webContents.send('gh-login-event', Object.assign({ type }, payload || {}));
  };

  const args = ['auth', 'login', '--web', '--hostname', hostname, '--git-protocol', 'https'];
  let child;
  try {
    child = spawn('gh', args, { stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (err) {
    return { error: err.message };
  }
  activeLoginChild = child;

  let combined = '';
  let codeSeen = false;
  let enterSent = false;
  let browserOpened = false;
  const verificationUrl = `https://${hostname}/login/device`;

  // Watchdogs. gh can hang in two distinct places: before printing the
  // one-time code (network/version issue) and after, while polling for
  // the user's authorization. Without bounds the renderer modal sits on
  // "Waiting…" forever and the user can only escape via window close.
  const CODE_TIMEOUT_MS = 30 * 1000;
  const AUTH_TIMEOUT_MS = 15 * 60 * 1000; // matches gh's internal default
  const codeTimer = setTimeout(() => {
    if (codeSeen) return;
    send('error', { message: 'gh did not produce a one-time code within 30s. Check `gh --version` and your network.' });
    killActiveLogin();
  }, CODE_TIMEOUT_MS);
  const authTimer = setTimeout(() => {
    send('error', { message: 'Sign-in timed out after 15 minutes. Try again.' });
    killActiveLogin();
  }, AUTH_TIMEOUT_MS);

  const onChunk = (chunk) => {
    const piece = chunk.toString();
    combined += piece;
    if (!codeSeen) {
      const code = parseGhDeviceCode(combined);
      if (code) {
        codeSeen = true;
        clearTimeout(codeTimer);
        send('code', { code, verificationUrl });
      }
    }
    if (codeSeen && !browserOpened && ghWantsUserToOpenBrowser(combined)) {
      browserOpened = true;
      Promise.resolve()
        .then(() => shell.openExternal(verificationUrl))
        .catch(() => { /* modal has an Open browser button */ });
    }
    // Older gh versions wait for Enter before opening the browser. Newer
    // versions skip it. Either is fine — we only feed \n if asked.
    if (codeSeen && !enterSent && /Press Enter/i.test(combined)) {
      enterSent = true;
      try { child.stdin.write('\n'); } catch { /* stdin may be closed */ }
    }
  };
  child.stdout.on('data', onChunk);
  child.stderr.on('data', onChunk);

  child.on('exit', (code, signal) => {
    activeLoginChild = null;
    clearTimeout(codeTimer);
    clearTimeout(authTimer);
    if (code === 0) {
      // Re-read accounts so the renderer can refresh without a second IPC
      // round-trip — and so we surface the freshly-logged-in username. The
      // checked read matters most here: during a REST outage gh calls the
      // token it just minted invalid, which would bounce the user straight
      // back into the login they just completed.
      clearGhTokenCache();
      clearOutageProbeCache();
      readGhAccountsChecked()
        .then(({ accounts }) => send('success', { accounts }))
        .catch(() => send('success', { accounts: readGhAccounts().accounts }));
      return;
    }
    if (signal === 'SIGTERM' || signal === 'SIGKILL') {
      send('cancelled', {});
      return;
    }
    send('error', {
      message: combined.trim() || `gh exited with code ${code}`,
      exitCode: code,
    });
  });
  child.on('error', (err) => {
    activeLoginChild = null;
    clearTimeout(codeTimer);
    clearTimeout(authTimer);
    send('error', { message: err.message });
  });

  return { ok: true };
});

ipcMain.handle('gh-login-cancel', async () => {
  killActiveLogin();
  return { ok: true };
});

// ---- Recent GitHub repos: list + clone-on-demand --------------------------
//
// Powers the New Task modal's "GitHub" section: the 5 most recently pushed
// repos the active gh account can push to (owned + collaborator + org).
// Each entry carries `localPath` when an existing clone is found among
// configured projects or under a known clone parent, so the renderer can
// switch straight to it instead of cloning again.

// origin URLs of every configured project (and the active repo), for matching
// listed GitHub repos to clones already on disk — including clones whose
// directory name differs from the repo name.
async function knownRepoRemotes() {
  const config = loadConfig();
  const paths = new Set();
  for (const p of config.projects || []) {
    if (p && p.path) paths.add(p.path);
  }
  if (config.repoPath) paths.add(config.repoPath);
  const out = [];
  await Promise.all(Array.from(paths).map(async (repoPath) => {
    try {
      const { stdout } = await execFileP('git', ['config', '--get', 'remote.origin.url'], {
        cwd: repoPath, timeout: 3000,
      });
      out.push({ path: repoPath, url: stdout.trim() });
    } catch { /* no origin / not a repo anymore — skip */ }
  }));
  return out;
}

// Where a fresh clone should land: the directory that already holds the most
// configured projects, falling back to ~/klaussy-projects.
function defaultCloneParent() {
  const config = loadConfig();
  const counts = new Map();
  const bump = (repoPath) => {
    const dir = path.dirname(repoPath);
    counts.set(dir, (counts.get(dir) || 0) + 1);
  };
  for (const p of config.projects || []) {
    if (p && p.path) bump(p.path);
  }
  if (config.repoPath) bump(config.repoPath);
  let best = null;
  let bestCount = 0;
  for (const [dir, count] of counts) {
    if (count > bestCount && fs.existsSync(dir)) { best = dir; bestCount = count; }
  }
  return best || path.join(os.homedir(), 'klaussy-projects');
}

// Does this remote URL point at owner/name? Anchored to the end so
// "owner/name-extra" doesn't match. Covers SSH and HTTPS forms.
function remoteMatches(url, nameWithOwner) {
  const escaped = nameWithOwner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('[:/]' + escaped + '(\\.git)?/?$', 'i').test(url.trim());
}

// origin URL of a top-level clone, read straight from .git/config — no git
// subprocess, so it's cheap enough to run across every discovered repo.
// (Discovery only returns repos where .git is a directory, so the file is
// always at this path; worktrees with a .git *file* return null, which is
// fine — they're never the canonical clone we're matching against.)
function originUrlOf(repoPath) {
  try {
    const conf = fs.readFileSync(path.join(repoPath, '.git', 'config'), 'utf-8');
    const m = conf.match(/\[remote "origin"\][^[]*?url\s*=\s*(.+)/);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

ipcMain.handle('gh-list-recent-repos', async () => {
  let repos;
  try {
    const { stdout } = await execFileP('gh', [
      'api', 'user/repos?sort=pushed&per_page=5&affiliation=owner,collaborator,organization_member',
    ], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
    repos = JSON.parse(stdout);
  } catch (err) {
    const msg = ((err.stderr ? String(err.stderr) : '') || err.message || '').trim().split('\n')[0];
    return { error: msg || 'Could not list GitHub repos' };
  }
  if (!Array.isArray(repos)) return { error: 'Unexpected response from gh api' };

  const remotes = await knownRepoRemotes();
  const cloneParent = defaultCloneParent();
  // Repos on disk beyond config.projects — same crawl as the Discovered
  // dropdown section (common dev dirs, org subdirs, scan roots). Matched by
  // origin URL (read from .git/config, no subprocess) rather than directory
  // name, so renamed clones (e.g. klaussy-agents cloned as "klaussy") still count.
  let discoveredRemotes = [];
  try {
    const discovered = await discoverReposOnDisk();
    discoveredRemotes = discovered
      .map((d) => ({ path: d.path, url: originUrlOf(d.path) }))
      .filter((d) => d.url);
  } catch { /* degrade to config-only matching */ }

  const out = [];
  for (const r of repos) {
    if (!r || !r.full_name || !r.name) continue;
    // Existing clone? Configured projects first, then discovered repos, then
    // <cloneParent>/<name> — all verified by origin URL before trusting.
    let localPath = null;
    const known = remotes.find((k) => remoteMatches(k.url, r.full_name))
      || discoveredRemotes.find((k) => remoteMatches(k.url, r.full_name));
    if (known) {
      localPath = known.path;
    } else {
      const direct = path.join(cloneParent, r.name);
      const directUrl = originUrlOf(direct);
      if (directUrl && remoteMatches(directUrl, r.full_name)) localPath = direct;
    }
    out.push({
      nameWithOwner: r.full_name,
      name: r.name,
      owner: r.owner ? r.owner.login : null,
      defaultBranch: r.default_branch || 'main',
      isPrivate: !!r.private,
      pushedAt: r.pushed_at || null,
      localPath,
    });
  }
  return { repos: out };
});

// Clone a GitHub repo into the default clone parent and adopt it as a
// configured project. Idempotent: an existing clone at the target path is
// adopted instead of re-cloned.
ipcMain.handle('gh-clone-repo', async (_event, { nameWithOwner }) => {
  if (typeof nameWithOwner !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(nameWithOwner)) {
    return { error: 'Invalid repository name: ' + nameWithOwner };
  }
  // path.join(parent, '..') must never escape the clone parent — GitHub can't
  // host dot-only names, so anything matching is a forged renderer payload.
  if (nameWithOwner.split('/').some((seg) => /^\.+$/.test(seg))) {
    return { error: 'Invalid repository name: ' + nameWithOwner };
  }
  const parent = defaultCloneParent();
  try {
    fs.mkdirSync(parent, { recursive: true });
  } catch (e) {
    return { error: 'Could not create clone directory ' + parent + ': ' + e.message };
  }

  const repoName = nameWithOwner.split('/')[1];
  const target = path.join(parent, repoName);

  const adopt = () => {
    const config = loadConfig();
    config.projects = config.projects || [];
    if (!config.projects.some((p) => p && p.path === target)) {
      config.projects.push({ name: repoName, path: target });
      saveConfig(config);
    }
    return { path: target, name: repoName };
  };

  if (fs.existsSync(target)) {
    // Adopt only if it's really a clone of the requested repo — a same-named
    // directory cloned from elsewhere must not be silently adopted (the
    // renderer would then toast success and switch to the wrong codebase).
    if (fs.existsSync(path.join(target, '.git'))) {
      try {
        const { stdout } = await execFileP('git', ['config', '--get', 'remote.origin.url'], {
          cwd: target, timeout: 3000,
        });
        if (remoteMatches(stdout, nameWithOwner)) return adopt();
      } catch { /* no origin — treat as a different repo below */ }
      return { error: target + ' already exists but is a clone of a different repository.' };
    }
    return { error: 'Path already exists and is not a git repo: ' + target };
  }

  try {
    await execFileP('gh', ['repo', 'clone', nameWithOwner, target], {
      timeout: 5 * 60 * 1000, maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    const tail = ((err.stderr ? String(err.stderr) : '') || err.message || '').trim().split('\n').pop();
    return { error: 'Clone failed: ' + tail };
  }
  return adopt();
});

// Probe each logged-in gh account's token against the GitHub REST API for
// the given PR. Returns the first account that gets a 200 response, or the
// currently-active account as fallback. Used by the picker to auto-switch
// when the user pastes a URL their currently-active account can't see.
//
// Scoped to github.com only — GHE autodetect is on the deferred list because
// account<->host binding needs careful handling (a single `gh` install can
// hold accounts across multiple hosts).
ipcMain.handle('gh-detect-account-for-repo', async (_event, { owner, repo, prNumber }) => {
  if (!owner || !repo || !prNumber) return { error: 'missing owner/repo/prNumber' };
  const { accounts: parsed, error } = await readGhAccountsChecked();
  if (parsed.length === 0 && error) return { error };
  // Skip accounts whose tokens gh has already flagged invalid — probing
  // them just wastes an API call that's guaranteed to 401.
  const accounts = parsed.filter((a) => a.valid);
  const active = accounts.find((a) => a.active);
  const activeUsername = active ? active.username : null;

  // Try the active account first so the common case (it works, skip the loop)
  // only costs one round trip.
  const ordered = active ? [active, ...accounts.filter((a) => !a.active)] : accounts.slice();
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${encodeURIComponent(prNumber)}`;
  for (const acc of ordered) {
    let token;
    try {
      token = execFileSync('gh', ['auth', 'token', '--user', acc.username], {
        stdio: 'pipe', timeout: 5000,
      }).toString().trim();
    } catch { continue; }
    if (!token) continue;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'klaussy-desktop',
        },
      });
      if (res.status === 200) {
        return { username: acc.username, active: acc.active === true, activeUsername };
      }
    } catch { /* network error — try next account */ }
  }
  // Nothing matched: return the active account so the caller can fall back
  // without switching.
  return { username: activeUsername, active: true, activeUsername, noMatch: true };
});

// Pre-launch dep check: probe gh + claude so a first-run dialog can guide
// the user through setup instead of letting them hit cryptic IPC errors
// downstream when these CLIs are missing or unauthed.
ipcMain.handle('check-dependencies', async () => {
  // Refresh PATH first — when the user clicks Re-check after running the
  // installer, freshly-installed binaries are in $PATH on disk but not yet
  // in our process.env. Lazy-required to avoid an import cycle
  // (app-events → ipc/tasks → ipc/gh).
  try {
    const { refreshSpawnPath } = require('../bootstrap/app-events');
    refreshSpawnPath();
  } catch { /* during early init the bootstrap module may not be ready */ }
  clearGhTokenCache();
  clearOutageProbeCache();

  const config = loadConfig();
  const claudeBin = config.claudePath || 'claude';
  // The user's current default agent — the one the installer offers and the
  // one we treat as "primary" for setup. Not hard-required: any installed
  // agent satisfies the setup gate (the renderer checks "≥1 agent installed").
  const defaultProvider = config.defaultProvider || config.defaultMode || 'claude';

  function probe(cmd, args) {
    try {
      const out = execFileSync(cmd, args, { stdio: 'pipe', timeout: 5000 }).toString().trim();
      return { ok: true, output: out };
    } catch (err) {
      return { ok: false, error: (err.stderr ? err.stderr.toString() : err.message).trim() };
    }
  }

  const devToolsInstalled = process.platform === 'darwin' ? probe('xcode-select', ['-p']).ok : null;
  const gitBin = gitBinToProbe({ platform: process.platform, devToolsInstalled, envPath: process.env.PATH });
  const gitVersion = gitBin ? probe(gitBin, ['--version']) : { ok: false };

  const ghVersion = probe('gh', ['--version']);
  const glabVersion = probe('glab', ['--version']);
  // Don't trust gh's exit code — it returns 1 if any account has a bad
  // token, even when others are fine. Treat gh as authed if at least one
  // account in the parsed status output is valid.
  const ghStatus = ghVersion.ok ? await readGhAccountsChecked() : { accounts: [], error: 'gh not installed' };
  const validAccounts = ghStatus.accounts.filter((a) => a.valid);
  const authed = validAccounts.length > 0;
  // Accounts gh called invalid that GitHub still accepts — the user is signed
  // in and must not be prompted, but calls may fail while the outage lasts.
  const outage = validAccounts.some((a) => a.outage);

  let glabStatus = { accounts: [], error: 'glab not installed' };
  if (glabVersion.ok) {
    try {
      const { readGlabAccounts } = require('./glab');
      glabStatus = readGlabAccounts();
    } catch (_) {}
  }
  const glabValidAccounts = (glabStatus.accounts || []).filter((a) => a.valid !== false);
  const glabAuthed = glabValidAccounts.length > 0;

  const claudeVersion = probe(claudeBin, ['--version']);

  // Probe every supported AI CLI so the Setup Check can list install status +
  // a one-line install command per agent (optional — only Claude is required).
  // Remote backends (Nemesis8) have no binary to probe or install — skip them.
  const agents = allProviders().filter((p) => !p.remoteBackend).map((p) => {
    const provider = getProvider(p.id);
    const bin = binFor(p.id, config);
    // `installed` comes from resolving the binary, not the probe below, which
    // only supplies the version string and gates the auth check.
    const resolved = resolveAgentBin(bin);
    const v = resolved ? probe(resolved, provider.versionArgs) : { ok: false, error: 'not found' };
    const auth = authMetaFor(p.id);
    // authed: true / false when we have a verified status probe, else null
    // (unknown) so the UI doesn't show a false "not signed in".
    // Note: a "not signed in" status often exits non-zero and writes to
    // stderr (e.g. `codex login status` → exit 1, stderr "Not logged in"), so
    // check both streams and don't require a clean exit.
    let authed = null;
    if (v.ok && auth.statusArgs) {
      const s = probe(resolved, auth.statusArgs);
      if (s.ok) {
        authed = !auth.notAuthedPattern.test(s.output || '');
      } else if (auth.notAuthedPattern.test(s.error || '')) {
        authed = false;
      }
    }
    return {
      id: p.id,
      name: `${p.displayName} (${p.defaultBin})`,
      installed: !!resolved,
      version: v.ok ? v.output.split('\n')[0] : (resolved ? 'installed (version unavailable)' : null),
      path: resolved || bin,
      isDefault: p.id === defaultProvider, // the user's current default agent
      installCommand: installCommandFor(p.id),
      authed,
      loginCommand: auth.loginCommand,
    };
  });
  const offers = signInOffer(agents.map((a) => ({ ...a, canSignIn: !!agentLoginScripts(a.id) })));
  for (const a of agents) a.signIn = offers[a.id];

  return {
    agents,
    // The current default agent — the renderer names it in the install bundle.
    // Any installed agent satisfies setup; this is just which one we'd install.
    defaultProvider,
    // The renderer uses `platform` to pick OS-appropriate install commands
    // (brew vs winget vs apt). We resolve it here rather than have the
    // renderer sniff navigator.platform — cleaner and matches what the rest
    // of the app uses for cross-platform branching.
    platform: process.platform,
    git: {
      installed: gitVersion.ok,
      version: gitVersion.ok ? gitVersion.output.split('\n')[0] : null,
      devToolsMissing: devToolsInstalled === false && !gitVersion.ok,
      installCommand: gitInstallCommand(process.platform),
    },
    gh: {
      installed: ghVersion.ok,
      authed,
      outage,
      version: ghVersion.ok ? ghVersion.output.split('\n')[0] : null,
      authError: authed ? null : (ghStatus.error || null),
      accounts: ghStatus.accounts,
    },
    glab: {
      installed: glabVersion.ok,
      authed: glabAuthed,
      version: glabVersion.ok ? glabVersion.output.split('\n')[0] : null,
      authError: glabAuthed ? null : (glabStatus.error || null),
      accounts: glabStatus.accounts || [],
    },
    bitbucket: {
      installed: true,
      authed: (() => {
        try {
          const { listBitbucketAccounts, getBitbucketAuth } = require('../util/bitbucket-api');
          return listBitbucketAccounts().length > 0 || !!getBitbucketAuth();
        } catch (_) { return false; }
      })(),
      accounts: (() => {
        try {
          const { listBitbucketAccounts } = require('../util/bitbucket-api');
          return listBitbucketAccounts();
        } catch (_) { return []; }
      })(),
    },
    // No CLI to install: a saved PAT or $AZURE_DEVOPS_EXT_PAT is all it needs.
    azure: (() => {
      const { listAzureAccounts, ENV_PAT } = require('../util/azure-api');
      const accounts = listAzureAccounts();
      return {
        installed: true,
        authed: accounts.some((a) => !a.needsReentry) || !!process.env[ENV_PAT],
        envPat: !!process.env[ENV_PAT],
        accounts,
      };
    })(),
    claude: {
      installed: claudeVersion.ok,
      version: claudeVersion.ok ? claudeVersion.output : null,
      path: claudeBin,
    },
  };
});

// One-click "install missing requirements" — writes a per-OS script to a
// temp file and opens the user's system terminal to run it. We deliberately
// run *outside* Maussian: brew/winget/apt all expect TTY-attached prompts
// (sudo password, OAuth callbacks, license confirms) and the user is used
// to seeing those in their normal terminal.
//
// Each script is idempotent — guarded with `command -v` (or `Get-Command`)
// so re-running it after a partial install just fills in the missing pieces.

// Agent installs are guarded and non-fatal so one failure can't abort the rest under `set -e`.
// What the install covers beyond git, Node, gh and the agents: Ollama (local
// tab autocomplete, ~2 GB) and glab (GitLab) only when asked for, so a first
// install is the essentials. extras: { ollama, glab }, booleans.
// For text dropped into a bash "..." string and a PowerShell '...' string.
function bashDq(s) { return String(s).replace(/[\\"$`]/g, '\\$&'); }
function psSq(s) { return String(s).replace(/'/g, "''"); }
function psDq(s) { return String(s).replace(/[`"$]/g, '`$&'); }

// Only a literal true asks for an extra.
function normalizeExtras(given) {
  const g = given && typeof given === 'object' ? given : {};
  return { ollama: g.ollama === true, glab: g.glab === true };
}

function extrasList(extras) {
  return [extras && extras.glab ? 'GitLab CLI' : null, extras && extras.ollama ? 'Ollama' : null].filter(Boolean);
}
function summaryLine(agents, extras) {
  const names = agents.map((a) => a.displayName).join(', ') || 'none selected';
  return ['Node', 'GitHub CLI', ...extrasList(extras)].join(', ') + ` + agent CLIs: ${names}`
    + (extras && extras.ollama ? ' (about 2 GB, mostly Ollama)' : '');
}

function installScriptMac(agents, extras = {}) {
  const formulas = ['node', 'gh', extras.glab ? 'glab' : null, extras.ollama ? 'ollama' : null].filter(Boolean).join(' ');
  const installs = agents.map((a) => `if ! command -v ${a.bin} >/dev/null 2>&1; then
  echo "→ ${bashDq(a.displayName)}: ${bashDq(a.installCommand)}"
  ${a.installCommand} || echo "⚠ ${bashDq(a.displayName)} install failed — retry it later."
fi`).join('\n\n');
  const logins = agents.map((a) => `echo "       • ${bashDq(a.displayName)}: ${bashDq(a.loginCommand)}"`).join('\n');
  return `#!/bin/bash
set -e
echo "Installing Maussian requirements…"
echo "(${bashDq(summaryLine(agents, extras))})"
echo

if ! xcode-select -p >/dev/null 2>&1; then
  echo "→ Xcode Command Line Tools (git, compilers) — finish the macOS dialog that opens."
  # Exits non-zero when the dialog is already open; the wait below is the real check.
  xcode-select --install || true
  sleep 10
  # The installer window stays open until the install finishes or is cancelled.
  until xcode-select -p >/dev/null 2>&1; do
    if ! pgrep -f "Install Command Line Developer Tools" >/dev/null 2>&1; then
      sleep 5
      xcode-select -p >/dev/null 2>&1 && break
      echo "✗ The Command Line Tools installer closed before finishing."
      echo "  Run 'xcode-select --install', finish it, then run Install requirements again."
      read -p "Press Enter to close this window…"
      exit 1
    fi
    sleep 5
  done
  echo "✓ Command Line Tools installed."
fi

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew not found. Installing…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  if [ -f /opt/homebrew/bin/brew ]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  elif [ -f /usr/local/bin/brew ]; then
    eval "$(/usr/local/bin/brew shellenv)"
  fi
fi

# brew install is idempotent — safe to call on already-installed formulas.
echo "→ brew install ${formulas}"
brew install ${formulas}

# Make brew's bins reachable in this shell before invoking npm —
# fresh installs add to PATH via shell rc files this subshell hasn't sourced.
export PATH="$(brew --prefix 2>/dev/null)/bin:$PATH"
hash -r

${installs}

echo
echo "✓ All requirements installed."
echo
echo "Next steps (back in Maussian, click Re-check if it hasn't updated):"
echo "  • Run 'gh auth login' to authenticate GitHub (or use Maussian's Sign in button)"${extras.glab ? `
echo "  • Run 'glab auth login' to authenticate GitLab"` : ''}
echo "  • Sign in to the agent(s) you'll use — run each once:"
${logins}
echo
read -p "Press Enter to close this window…"
`;
}

function installScriptWin(agents, extras = {}) {
  // Per-agent: skip if already on PATH; a failure is caught so it can't abort
  // the rest (ErrorActionPreference is 'Stop').
  const installs = agents.map((a) => `if (-not (Test-Cmd ${a.bin})) {
  Write-Host '→ ${psSq(a.displayName)}'
  try { ${a.installCommand} } catch { Write-Host "⚠ ${psDq(a.displayName)} install failed: $_" }
  Sync-Path
}`).join('\n\n');
  const logins = agents.map((a) => `Write-Host '       • ${psSq(a.displayName)}: ${psSq(a.loginCommand)}'`).join('\n');
  return `$ErrorActionPreference = 'Stop'
Write-Host 'Installing Maussian requirements…'
Write-Host '(${psSq(summaryLine(agents, extras))})'
Write-Host ''

function Test-Cmd($name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }

# Refresh PATH from registry so Test-Cmd sees anything added by prior installs
# (winget edits machine env, the session doesn't pick that up otherwise).
function Sync-Path {
  $machine = [Environment]::GetEnvironmentVariable('Path','Machine')
  $user    = [Environment]::GetEnvironmentVariable('Path','User')
  $env:Path = "$machine;$user"
}
Sync-Path

Write-Host '→ winget install Git, Node, GitHub CLI${extrasList(extras).map((x) => `, ${x}`).join('')}'
winget install --id Git.Git         -e --accept-source-agreements --accept-package-agreements
winget install --id OpenJS.NodeJS   -e --accept-source-agreements --accept-package-agreements
winget install --id GitHub.cli      -e --accept-source-agreements --accept-package-agreements${extras.glab ? `
try { winget install --id GitLab.glab -e --accept-source-agreements --accept-package-agreements } catch {}` : ''}${extras.ollama ? `
try { winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements } catch { Write-Host "⚠ Ollama install failed: $_" }` : ''}

Sync-Path

${installs}

Write-Host ''
Write-Host '✓ All requirements installed.' -ForegroundColor Green
Write-Host ''
Write-Host 'Next steps:'
Write-Host '  • Run ''gh auth login'' to authenticate GitHub (or use Maussian''s Sign in button)'${extras.glab ? `
Write-Host '  • Run ''glab auth login'' to authenticate GitLab'` : ''}
Write-Host '  • Sign in to the agent(s) you''ll use — run each once:'
${logins}
Write-Host ''
Read-Host 'Press Enter to close this window'
`;
}

function installScriptLinux(agents, extras = {}) {
  // Per-agent: npm-global writes into the apt-installed system node_modules, so
  // it needs root; a script installer (e.g. Antigravity's curl|bash) installs
  // into the user's home (~/.local/bin) and must NOT run under sudo, or it lands
  // in root's home and stays off the user's PATH. Guarded + non-fatal.
  const installs = agents.map((a) => {
    const line = a.installCommand.startsWith('npm ') ? `sudo ${a.installCommand}` : a.installCommand;
    return `if ! command -v ${a.bin} >/dev/null 2>&1; then
  echo "→ ${bashDq(a.displayName)}: ${bashDq(line)}"
  ${line} || echo "⚠ ${bashDq(a.displayName)} install failed — retry it later."
fi`;
  }).join('\n\n');
  const logins = agents.map((a) => `echo "       • ${bashDq(a.displayName)}: ${bashDq(a.loginCommand)}"`).join('\n');
  return `#!/bin/bash
set -e
echo "Installing Maussian requirements…"
echo "(${bashDq(summaryLine(agents, extras))})"
echo "(sudo password may be required)"
echo

echo "→ apt install git, nodejs, npm, gh${extras.glab ? ', glab' : ''}"
sudo apt update
sudo apt install -y git nodejs npm gh || sudo apt install -y git nodejs npm
if ! command -v gh >/dev/null 2>&1; then
  echo "⚠ GitHub CLI (gh) isn't in this system's apt sources. Install it from https://github.com/cli/cli#installation"
fi${extras.glab ? `
if ! command -v glab >/dev/null 2>&1; then
  sudo apt install -y glab || echo "⚠ glab not found in apt repo — install from gitlab.com/gitlab-org/cli"
fi` : ''}
hash -r

${installs}
hash -r

${extras.ollama ? `if ! command -v ollama >/dev/null 2>&1; then
  echo "→ curl … | sh   (official Ollama installer; sudo for the daemon)"
  curl -fsSL https://ollama.com/install.sh | sh
fi
` : ''}
echo
echo "✓ All requirements installed."
echo
echo "Next steps:"
echo "  • Run 'gh auth login' to authenticate GitHub (or use Maussian's Sign in button)"${extras.glab ? `
echo "  • Run 'glab auth login' to authenticate GitLab"` : ''}
echo "  • Sign in to the agent(s) you'll use — run each once:"
${logins}
echo
read -p "Press Enter to close this window…"
`;
}

function installerAgentsInfo(agentIds) {
  const wanted = new Set(Array.isArray(agentIds) ? agentIds : []);
  return allProviders()
    .filter((p) => wanted.has(p.id))
    .map((p) => {
      const auth = authMetaFor(p.id) || {};
      return {
        displayName: p.displayName,
        bin: p.defaultBin,
        // Tailored to this host's OS — npm providers get "npm install -g <pkg>";
        // script installers (e.g. Antigravity) get the curl|bash form on
        // mac/Linux and the PowerShell irm|iex form on Windows.
        installCommand: installCommandFor(p.id, process.platform),
        loginCommand: auth.loginCommand || p.defaultBin,
      };
    })
    .filter((a) => a.installCommand);
}

// Pick the first terminal emulator that exists on the user's PATH. Linux
// has no canonical "open a terminal" command — distros ship different
// emulators — so we probe a known list and fall back to xterm.
function findLinuxTerminal() {
  const candidates = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'xterm'];
  for (const term of candidates) {
    try {
      execFileSync('which', [term], { stdio: 'pipe' });
      return term;
    } catch { /* not found, try next */ }
  }
  return null;
}

async function openScriptInTerminal(stem, scripts) {
  const platform = process.platform;
  const base = path.join(os.tmpdir(), `${stem}-${Date.now()}`);

  if (platform === 'darwin') {
    const scriptPath = `${base}.command`;
    fs.writeFileSync(scriptPath, scripts.mac, { mode: 0o755 });
    await openInMacTerminal(scriptPath);
    return { ok: true };
  }

  if (platform === 'win32') {
    const scriptPath = `${base}.ps1`;
    fs.writeFileSync(scriptPath, scripts.win);
    // -NoExit keeps the window open; `start` needs the empty title argument.
    spawn('cmd', [
      '/c', 'start', '""',
      'powershell', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
    ], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    return { ok: true };
  }

  const term = findLinuxTerminal();
  if (!term) {
    return { error: 'No terminal emulator found. Install one of: gnome-terminal, konsole, xterm.' };
  }
  const scriptPath = `${base}.sh`;
  fs.writeFileSync(scriptPath, scripts.linux, { mode: 0o755 });
  // gnome-terminal takes `-- cmd`; xterm/konsole/xfce4 take `-e cmd`.
  const args = term === 'gnome-terminal' ? ['--', 'bash', scriptPath] : ['-e', `bash ${scriptPath}`];
  spawn(term, args, { detached: true, stdio: 'ignore' }).unref();
  return { ok: true };
}

// What the Setup Check polls while an install runs: binaries on disk, nothing run.
ipcMain.handle('check-dependencies-quick', () => {
  const config = loadConfig();
  const agents = {};
  for (const p of allProviders()) if (!p.remoteBackend) agents[p.id] = binFor(p.id, config);
  return require('../util/quick-deps').quickDeps(agents);
});

ipcMain.handle('install-requirements', async (_event, opts) => {
  const agents = installerAgentsInfo(opts && opts.agentIds);
  const extras = normalizeExtras(opts && opts.extras);
  try {
    return await openScriptInTerminal('klaussy-install', {
      mac: installScriptMac(agents, extras),
      win: installScriptWin(agents, extras),
      linux: installScriptLinux(agents, extras),
    });
  } catch (err) {
    return { error: err.message };
  }
});

// Opens Apple's GUI installer; it exits non-zero if the tools are already installed.
ipcMain.handle('install-dev-tools', async () => {
  if (process.platform !== 'darwin') return { error: 'Command Line Tools are macOS-only.' };
  try {
    await execFileP('xcode-select', ['--install'], { timeout: 15000 });
    return { ok: true };
  } catch (err) {
    const msg = `${(err && err.stderr) || ''}${(err && err.message) || ''}`;
    if (/already installed/i.test(msg)) return { ok: true, alreadyInstalled: true };
    return { error: msg.trim() || 'xcode-select --install failed' };
  }
});

function ghLoginScripts(hostname) {
  const cmd = `gh auth login --hostname '${hostname}'`;
  const posix = `#!/bin/bash\n${cmd}\necho\nread -p "Done. Return to Maussian and click Re-check. Press Enter to close…"\n`;
  return {
    mac: posix,
    linux: posix,
    win: `${cmd}\nWrite-Host ''\nRead-Host 'Done. Return to Maussian and click Re-check. Press Enter to close'\n`,
  };
}

// Signing in to an agent, in a terminal: its own login command, from the
// provider table (never from the page), run through the binary the Setup
// Check found (`bin`, which honors a configured path) when there is one. Some
// agents sign in on first run, so their command is the bare CLI; the note says
// how to get back out. Null for an unknown agent, one with nothing to sign in
// to here, or an odd command.
const LOGIN_CMD_RE = /^[a-z][\w-]*( [a-z][\w-]*)*$/;
function shSq(s) { return `'${String(s).replace(/'/g, "'\\''")}'`; }
function agentLoginScripts(agentId, { bin } = {}) {
  const p = getProvider(agentId);
  if (!p || p.remoteBackend || agentId === 'ollama') return null;
  const cmd = authMetaFor(agentId).loginCommand;
  if (!cmd || !LOGIN_CMD_RE.test(cmd)) return null;
  const [exe, ...args] = cmd.split(' ');
  const tail = args.length ? ` ${args.join(' ')}` : '';
  const name = p.displayName || agentId;
  const hint = args.length
    ? 'Follow the prompts to sign in.'
    : `${name} starts and asks you to sign in. Once you're signed in, quit it (/exit or Ctrl+C).`;
  const posix = `#!/bin/bash
# Fresh installs land in these; a new shell may not have them on PATH yet.
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
echo "Signing in to ${bashDq(name)}."
echo "${bashDq(hint)}"
echo
${bin ? shSq(bin) : exe}${tail}
echo
read -p "Done. Go back to Maussian. Press Enter to close…"
`;
  const win = `# A fresh install may not be on this window's PATH yet.
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
Write-Host 'Signing in to ${psSq(name)}.'
Write-Host '${psSq(hint)}'
Write-Host ''
& ${bin ? `'${psSq(bin)}'` : exe}${tail}
Write-Host ''
Read-Host 'Done. Go back to Maussian. Press Enter to close'
`;
  return { mac: posix, linux: posix, win };
}

// Which agents the Setup Check offers a terminal sign-in for: 'needed' when a
// probe says it's signed out; 'suggested' when it's the only agent installed
// and nothing can tell (a first setup, where it most likely isn't signed in
// yet); otherwise null, so a working setup isn't cluttered with buttons.
// agents: [{ id, installed, authed, canSignIn }].
function signInOffer(agents) {
  const installed = agents.filter((a) => a.installed).length;
  const out = {};
  for (const a of agents) {
    out[a.id] = !a.installed || !a.canSignIn ? null
      : a.authed === false ? 'needed'
        : a.authed !== true && installed === 1 ? 'suggested' : null;
  }
  return out;
}

ipcMain.handle('agent-login-terminal', async (_event, opts) => {
  const agentId = opts && opts.agentId;
  const p = getProvider(agentId);
  const scripts = p && agentLoginScripts(agentId, { bin: resolveAgentBin(binFor(agentId, loadConfig())) });
  if (!scripts) return { error: 'There’s no sign-in for that agent here.' };
  try {
    return await openScriptInTerminal('maussian-agent-login', scripts);
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('gh-login-terminal', async (_event, opts) => {
  const hostname = (opts && opts.hostname) || 'github.com';
  if (!GH_HOSTNAME_RE.test(hostname)) return { error: 'Invalid hostname.' };
  try {
    return await openScriptInTerminal('klaussy-gh-login', ghLoginScripts(hostname));
  } catch (err) {
    return { error: err.message };
  }
});

// ---- CI/CD Status (Feature 3) ----

ipcMain.handle('ci-status', async (_event, { worktreePath, branch }) => {
  try {
    const output = ghExec([
      'run', 'list', '--branch', branch, '--limit', '5',
      '--json', 'status,conclusion,name,url,createdAt'
    ], { cwd: worktreePath, stdio: 'pipe', timeout: 10000 }).toString();
    return { runs: JSON.parse(output) };
  } catch (err) {
    return { runs: [], error: err.stderr ? err.stderr.toString() : err.message };
  }
});

ipcMain.handle('ci-run-logs', async (_event, { worktreePath, runId }) => {
  try {
    const output = ghExec(['run', 'view', String(runId), '--log-failed'], {
      cwd: worktreePath, stdio: 'pipe', timeout: 15000, maxBuffer: 5 * 1024 * 1024
    }).toString();
    return { logs: output };
  } catch (err) {
    return { logs: '', error: err.stderr ? err.stderr.toString() : err.message };
  }
});

module.exports = {
  readGhAccountsChecked,
  installerAgentsInfo,
  installScriptMac,
  installScriptWin,
  installScriptLinux,
  ghLoginScripts,
  normalizeExtras,
  agentLoginScripts,
  signInOffer,
  withEnvToken,
  GH_HOSTNAME_RE,
};
