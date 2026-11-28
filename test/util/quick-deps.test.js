require('../setup');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { quickDeps } = require('../../main/util/quick-deps');

function binDir(t, names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-deps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const n of names) fs.writeFileSync(path.join(dir, n), '#!/bin/sh\n', { mode: 0o755 });
  return dir;
}

test('finds CLIs in PATH’s folders without running them', (t) => {
  const dir = binDir(t, ['gh', 'claude', 'git']);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const r = quickDeps({ claude: 'claude', other: 'no-such-agent-cli-xyz' }, { platform: 'linux', env: { PATH: dir }, home });
  assert.equal(r.gh, true);
  assert.equal(r.git, true);
  assert.deepEqual(r.agents, { claude: true, other: false });
});

test('a configured path is checked as a file', (t) => {
  const dir = binDir(t, ['my-claude']);
  const r = quickDeps({ claude: path.join(dir, 'my-claude'), codex: path.join(dir, 'nope') }, { platform: 'linux', env: { PATH: '' }, home: dir });
  assert.deepEqual(r.agents, { claude: true, codex: false });
});

test('on a Mac, /usr/bin/git alone isn’t git: it needs the Command Line Tools', (t) => {
  const dir = binDir(t, ['git']);
  const r = quickDeps({}, { platform: 'darwin', env: { PATH: dir }, home: dir });
  const clt = fs.existsSync('/Library/Developer/CommandLineTools/usr/bin/git') || fs.existsSync('/Applications/Xcode.app/Contents/Developer/usr/bin/git');
  assert.equal(r.git, clt);
});

test('Windows looks for PATHEXT extensions', (t) => {
  const dir = binDir(t, ['gh.exe', 'claude.cmd']);
  const r = quickDeps({ claude: 'claude' }, { platform: 'win32', env: { PATH: dir, PATHEXT: '.EXE;.CMD' }, home: dir });
  assert.equal(r.gh, true);
  assert.equal(r.agents.claude, true);
});
