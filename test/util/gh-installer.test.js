require('../setup');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  installerAgentsInfo,
  installScriptMac,
  installScriptWin,
  installScriptLinux,
  ghLoginScripts,
  normalizeExtras,
  agentLoginScripts,
  signInOffer,
  GH_HOSTNAME_RE,
} = require('../../main/ipc/gh');

test('only the ticked agents are installed, unknown ids are dropped', () => {
  const names = installerAgentsInfo(['claude', 'codex', 'not-an-agent']).map((a) => a.bin);
  assert.deepEqual(names.sort(), ['claude', 'codex']);
});

test('no selection installs no agents', () => {
  assert.deepEqual(installerAgentsInfo([]), []);
  assert.deepEqual(installerAgentsInfo(undefined), []);
});

test('the Mac script installs the Command Line Tools first and bails if the installer closes', () => {
  const script = installScriptMac([]);
  assert.match(script, /none selected/);
  const clt = script.indexOf('xcode-select --install');
  assert.ok(clt > 0 && clt < script.indexOf('brew install'));
  assert.match(script, /pgrep -f "Install Command Line Developer Tools"/);
});

test('generated bash scripts parse', { skip: process.platform === 'win32' && 'no bash' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-installer-'));
  const agents = installerAgentsInfo(['claude']);
  for (const [name, body] of [
    ['mac', installScriptMac(agents)],
    ['linux', installScriptLinux(agents)],
    ['login', ghLoginScripts('github.com').mac],
  ]) {
    const file = path.join(dir, `${name}.sh`);
    fs.writeFileSync(file, body);
    execFileSync('bash', ['-n', file]);
  }
});

test('Windows and Linux scripts install git', () => {
  assert.match(installScriptWin([]), /winget install --id Git\.Git/);
  assert.match(installScriptLinux([]), /apt install -y git /);
});

test('hostnames with shell metacharacters are rejected', () => {
  assert.ok(GH_HOSTNAME_RE.test('github.com'));
  assert.ok(GH_HOSTNAME_RE.test('ghe.example.com:8443'));
  for (const bad of ['github.com; rm -rf ~', "x'y", '$(id)', 'a b', '']) {
    assert.equal(GH_HOSTNAME_RE.test(bad), false, bad);
  }
});

test('a first install is the essentials: no Ollama or glab unless asked for', () => {
  const agents = installerAgentsInfo(['claude']);
  const mac = installScriptMac(agents);
  assert.match(mac, /\nbrew install node gh\n/);
  assert.doesNotMatch(mac, /ollama|glab/i);
  assert.doesNotMatch(installScriptLinux(agents), /ollama\.com|apt install -y glab/);
  assert.doesNotMatch(installScriptWin(agents), /Ollama\.Ollama|GitLab\.glab/);
});

test('ticked extras are installed, on every platform', () => {
  const extras = { ollama: true, glab: true };
  assert.match(installScriptMac([], extras), /brew install node gh glab ollama\n/);
  assert.match(installScriptMac([], extras), /about 2 GB, mostly Ollama/);
  const linux = installScriptLinux([], extras);
  assert.match(linux, /curl -fsSL https:\/\/ollama\.com\/install\.sh \| sh/);
  assert.match(linux, /apt install -y glab/);
  const win = installScriptWin([], extras);
  assert.match(win, /winget install --id Ollama\.Ollama/);
  assert.match(win, /winget install --id GitLab\.glab/);
  assert.match(installScriptMac([], { glab: true }), /brew install node gh glab\n/);
});

test('scripts with and without extras parse', { skip: process.platform === 'win32' && 'no bash' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-installer-extras-'));
  for (const extras of [{}, { ollama: true }, { glab: true }, { ollama: true, glab: true }]) {
    for (const [name, body] of [['mac', installScriptMac([], extras)], ['linux', installScriptLinux([], extras)]]) {
      const file = path.join(dir, `${name}.sh`);
      fs.writeFileSync(file, body);
      execFileSync('bash', ['-n', file]);
    }
  }
});

test('only a literal true asks for an extra', () => {
  assert.deepEqual(normalizeExtras({ ollama: true, glab: 'yes' }), { ollama: true, glab: false });
  assert.deepEqual(normalizeExtras(undefined), { ollama: false, glab: false });
  assert.deepEqual(normalizeExtras('ollama'), { ollama: false, glab: false });
  assert.deepEqual(normalizeExtras({ ollama: 1, glab: true, rm: true }), { ollama: false, glab: true });
});

test('the Windows script with extras keeps optional installs non-fatal and quotes names', () => {
  const win = installScriptWin([{ displayName: "O'Brien's CLI", bin: 'ob', installCommand: 'npm install -g ob', loginCommand: 'ob login' }], { ollama: true, glab: true });
  assert.match(win, /try \{ winget install --id Ollama\.Ollama [^\n]*\} catch/);
  assert.match(win, /try \{ winget install --id GitLab\.glab [^\n]*\} catch/);
  assert.match(win, /Write-Host '→ O''Brien''s CLI'/);
  assert.doesNotMatch(win, /'→ O'Brien/);
});

test('Linux says so when gh didn’t install, instead of claiming everything did', () => {
  assert.match(installScriptLinux([]), /if ! command -v gh >\/dev\/null 2>&1; then\n\s+echo "⚠ GitHub CLI \(gh\) isn't in this system's apt sources/);
});

test('signing in to an agent runs its own login command, and says how to get back out of first-run ones', () => {
  const codex = agentLoginScripts('codex');
  assert.match(codex.mac, /\ncodex login\n/);
  assert.match(codex.mac, /Follow the prompts/);
  const claude = agentLoginScripts('claude');
  assert.match(claude.mac, /\nclaude\n/);
  assert.match(claude.mac, /quit it \(\/exit or Ctrl\+C\)/);
  assert.match(claude.win, /\n& claude\n/);
});

test('no sign-in script for an unknown agent, Ollama, or anything the page makes up', () => {
  for (const id of ['not-an-agent', 'ollama', '', undefined, '; rm -rf ~', '__proto__']) {
    assert.equal(agentLoginScripts(id), null, String(id));
  }
});

test('agent sign-in scripts parse', { skip: process.platform === 'win32' && 'no bash' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-login-'));
  for (const id of ['claude', 'codex', 'cursor', 'opencode', 'kimi']) {
    const scripts = agentLoginScripts(id);
    assert.ok(scripts, id);
    const file = path.join(dir, `${id}.sh`);
    fs.writeFileSync(file, scripts.mac);
    execFileSync('bash', ['-n', file]);
  }
});

test('sign-in runs the binary the Setup Check found, quoted, with the command’s arguments', () => {
  const s = agentLoginScripts('codex', { bin: "/Users/o'neil/My Tools/codex" });
  assert.match(s.mac, /\n'\/Users\/o'\\''neil\/My Tools\/codex' login\n/);
  assert.match(s.win, /\n& '\/Users\/o''neil\/My Tools\/codex' login\n/);
  assert.match(s.win, /GetEnvironmentVariable\('Path','Machine'\)/, 'Windows refreshes PATH');
  assert.match(agentLoginScripts('claude', { bin: '/opt/homebrew/bin/claude' }).mac, /\n'\/opt\/homebrew\/bin\/claude'\n/);
});

test('the Windows sign-in script quotes the agent’s name', () => {
  const win = agentLoginScripts('claude').win;
  assert.match(win, /Write-Host 'Signing in to [^']+\.'/);
  assert.match(win, /Write-Host '[^\n]*you''re signed in[^\n]*'/);
});

test('sign-in is offered when it’s needed, or for the only agent of a first setup, never on a working setup', () => {
  const a = (id, installed, authed, canSignIn = true) => ({ id, installed, authed, canSignIn });
  // A first setup: one agent, nothing can tell whether it's signed in.
  assert.deepEqual(signInOffer([a('claude', true, null), a('codex', false, null)]), { claude: 'suggested', codex: null });
  // Known signed out, however many agents.
  assert.deepEqual(signInOffer([a('claude', true, null), a('codex', true, false)]), { claude: null, codex: 'needed' });
  // Signed in, or several agents with unknown state: nothing.
  assert.deepEqual(signInOffer([a('codex', true, true)]), { codex: null });
  assert.deepEqual(signInOffer([a('claude', true, null), a('copilot', true, null)]), { claude: null, copilot: null });
  // Nothing to sign in with.
  assert.deepEqual(signInOffer([a('ollama', true, null, false)]), { ollama: null });
});
