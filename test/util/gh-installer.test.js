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
