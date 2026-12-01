require('../setup');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pt = require('../../main/util/python-tools');

function fakeBundle(dir, python = '/opt/py/bin/python3') {
  return {
    dir,
    python,
    stamp: 'abc123',
    versions: { mauss: '0.47.0', 'maussian-repo-conventions': '1.10.0' },
    scripts: { klaussy: 'klaussy.cli:main', 'klaussy-hook': 'klaussy._hooklauncher:main', conventions: 'conventions.cli:main' },
  };
}

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'python-tools-home-'));
}

test('the launcher code imports the entry point and keeps the command name in argv[0]', () => {
  assert.equal(
    pt.pythonCode('klaussy-hook', 'klaussy._hooklauncher:main'),
    'import sys; sys.argv[0] = "klaussy-hook"; from klaussy._hooklauncher import main as _f; sys.exit(_f())',
  );
  assert.equal(pt.pythonCode('x', 'pkg.mod:app.run'), 'import sys; sys.argv[0] = "x"; from pkg.mod import app as _f; sys.exit(_f.run())');
});

test('an entry point that could break out of the launcher is refused', () => {
  assert.throws(() => pt.pythonCode('klaussy', 'os:system("x")'));
  assert.throws(() => pt.pythonCode('a b', 'klaussy.cli:main'));
});

test('a bundled command runs on the bundled interpreter, isolated from the user\'s Python setup', () => {
  const inv = pt.toolInvocation('klaussy', fakeBundle('/b'));
  assert.equal(inv.bundled, true);
  assert.equal(inv.file, '/opt/py/bin/python3');
  assert.deepEqual(inv.args.slice(0, 3), ['-I', '-B', '-c']);
  assert.match(inv.args[3], /from klaussy\.cli import main/);
});

test('without a bundle the command comes from PATH', () => {
  assert.deepEqual(pt.toolInvocation('klaussy', null), { file: 'klaussy', args: [], bundled: false });
  assert.equal(pt.toolInvocation('nope', fakeBundle('/b')).bundled, false);
});

test('launchers land in ~/.klaussy/bin and fill ~/.local/bin where nothing else provides the command', () => {
  const home = tmpHome();
  const r = pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'darwin', pathEnv: '' });
  assert.deepEqual(r.app.sort(), ['conventions', 'klaussy', 'klaussy-hook']);
  assert.deepEqual(r.local.sort(), ['conventions', 'klaussy', 'klaussy-hook']);
  const hook = path.join(home, '.klaussy', 'bin', 'klaussy-hook');
  const text = fs.readFileSync(hook, 'utf8');
  assert.match(text, /^#!\/bin\/sh\n/);
  assert.match(text, /exec '\/opt\/py\/bin\/python3' -I -B -c '.*klaussy\._hooklauncher.*' "\$@"/);
  assert.ok(fs.statSync(hook).mode & 0o111, 'executable');
  assert.equal(fs.readFileSync(path.join(home, '.local', 'bin', 'klaussy-hook'), 'utf8'), text);
});

test('a user\'s own command in ~/.local/bin is left alone', () => {
  const home = tmpHome();
  const local = path.join(home, '.local', 'bin');
  fs.mkdirSync(local, { recursive: true });
  fs.writeFileSync(path.join(local, 'klaussy'), '#!/bin/sh\necho mine\n');
  const r = pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'linux', pathEnv: '' });
  assert.ok(r.skipped.includes('klaussy'));
  assert.equal(fs.readFileSync(path.join(local, 'klaussy'), 'utf8'), '#!/bin/sh\necho mine\n');
  assert.ok(r.local.includes('klaussy-hook'));
});

test('a dangling pipx link in ~/.local/bin counts as free', { skip: process.platform === 'win32' && 'symlinks need admin' }, () => {
  const home = tmpHome();
  const local = path.join(home, '.local', 'bin');
  fs.mkdirSync(local, { recursive: true });
  fs.symlinkSync(path.join(home, 'gone', 'venv', 'bin', 'klaussy-hook'), path.join(local, 'klaussy-hook'));
  const r = pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'linux', pathEnv: '' });
  assert.ok(r.local.includes('klaussy-hook'));
  assert.ok(!fs.lstatSync(path.join(local, 'klaussy-hook')).isSymbolicLink());
  assert.ok(fs.readFileSync(path.join(local, 'klaussy-hook'), 'utf8').includes(pt.SHIM_MARK));
});

test('once the user installs the command elsewhere on PATH, our ~/.local/bin launcher steps aside', () => {
  const home = tmpHome();
  pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'linux', pathEnv: '' });
  const theirs = fs.mkdtempSync(path.join(os.tmpdir(), 'their-bin-'));
  fs.writeFileSync(path.join(theirs, 'conventions'), '#!/bin/sh\n', { mode: 0o755 });
  const r = pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'linux', pathEnv: theirs });
  assert.ok(r.skipped.includes('conventions'));
  assert.equal(fs.existsSync(path.join(home, '.local', 'bin', 'conventions')), false);
  // Agents the app starts still get the bundled one.
  assert.ok(fs.existsSync(path.join(home, '.klaussy', 'bin', 'conventions')));
});

test('a launcher for a command the bundle dropped is removed, other files are kept', () => {
  const home = tmpHome();
  pt.installShims({ bundle: fakeBundle('/b'), home, platform: 'linux', pathEnv: '' });
  const appBin = path.join(home, '.klaussy', 'bin');
  fs.writeFileSync(path.join(appBin, 'someone-elses'), 'x');
  const smaller = fakeBundle('/b');
  delete smaller.scripts.conventions;
  pt.installShims({ bundle: smaller, home, platform: 'linux', pathEnv: '' });
  assert.equal(fs.existsSync(path.join(appBin, 'conventions')), false);
  assert.ok(fs.existsSync(path.join(appBin, 'someone-elses')));
});

test('on Windows each command gets a Git Bash script and a .cmd', () => {
  const home = tmpHome();
  const bundle = fakeBundle('C:\\b', 'C:\\Program Files\\Maussian\\resources\\python-tools\\python\\python.exe');
  pt.installShims({ bundle, home, platform: 'win32', pathEnv: '' });
  const appBin = path.join(home, '.klaussy', 'bin');
  const sh = fs.readFileSync(path.join(appBin, 'klaussy-hook'), 'utf8');
  assert.match(sh, /exec 'C:\/Program Files\/Maussian\/resources\/python-tools\/python\/python\.exe' -I -B -c/);
  const cmd = fs.readFileSync(path.join(appBin, 'klaussy-hook.cmd'), 'utf8');
  assert.match(cmd, /^@echo off\r\n/);
  assert.match(cmd, /"C:\\Program Files\\Maussian\\resources\\python-tools\\python\\python\.exe" -I -B -c "import sys; sys\.argv\[0\] = 'klaussy-hook'; .*" %\*\r\n$/);
});

test('AppImage, portable and translocated runs count as ephemeral', () => {
  assert.equal(pt.isEphemeral('/opt/Maussian/resources/python-tools', {}), false);
  assert.equal(pt.isEphemeral('/tmp/.mount_x/resources/python-tools', { APPIMAGE: '/home/u/M.AppImage' }), true);
  assert.equal(pt.isEphemeral('C:\\t\\resources\\python-tools', { PORTABLE_EXECUTABLE_DIR: 'C:\\d' }), true);
  assert.equal(pt.isEphemeral('/private/var/folders/x/AppTranslocation/y/Maussian.app/Contents/Resources/python-tools', {}), true);
});

test('readBundle wants tools.json and the interpreter it names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  assert.equal(pt.readBundle(dir), null);
  fs.writeFileSync(path.join(dir, 'tools.json'), JSON.stringify({ python: 'python/bin/python3', stamp: 's', versions: {}, scripts: {} }));
  assert.equal(pt.readBundle(dir), null, 'interpreter missing');
  fs.mkdirSync(path.join(dir, 'python', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'python', 'bin', 'python3'), '');
  assert.equal(pt.readBundle(dir).python, path.join(dir, 'python', 'bin', 'python3'));
});

test('an ephemeral bundle is copied home once and the launchers point at the copy', async () => {
  const home = tmpHome();
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-res-'));
  fs.mkdirSync(path.join(src, 'python', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(src, 'python', 'bin', 'python3'), '');
  fs.writeFileSync(path.join(src, 'tools.json'), JSON.stringify({
    python: 'python/bin/python3', stamp: 'v2', versions: { mauss: '0.47.0' }, scripts: { klaussy: 'klaussy.cli:main' },
  }));
  const old = path.join(home, '.klaussy', 'python-tools', 'v1');
  const otherRunning = path.join(home, '.klaussy', 'python-tools', 'v0');
  fs.mkdirSync(old, { recursive: true });
  fs.mkdirSync(otherRunning, { recursive: true });
  const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  fs.utimesSync(old, longAgo, longAgo);
  pt.setBundle(pt.readBundle(src));
  try {
    const b = await pt.prepareBundle({ home, env: { APPIMAGE: '/x.AppImage' }, log: () => {} });
    const copy = path.join(home, '.klaussy', 'python-tools', 'v2');
    assert.equal(b.dir, copy);
    assert.deepEqual(fs.readdirSync(path.join(home, '.klaussy', 'python-tools')).sort(), ['v0', 'v2'],
      'a stale copy goes, one another running version used recently stays');
    assert.match(fs.readFileSync(path.join(home, '.klaussy', 'bin', 'klaussy'), 'utf8'), new RegExp(copy.replace(/[\\.]/g, '\\$&')));
  } finally {
    pt.setBundle(null);
  }
});

test('a failure writing the launchers is kept for the app to show', async () => {
  const home = tmpHome();
  fs.writeFileSync(path.join(home, '.klaussy'), 'a file where the folder should be');
  pt.setBundle(fakeBundle('/b'));
  try {
    await pt.prepareBundle({ home, env: {}, log: () => {} });
    assert.match(await pt.launcherError(), /EEXIST|ENOTDIR/);
    fs.rmSync(path.join(home, '.klaussy'));
    await pt.prepareBundle({ home, env: {}, log: () => {} });
    assert.equal(await pt.launcherError(), null, 'a later success clears it');
  } finally {
    pt.setBundle(null);
  }
});

test('the sh launcher quotes the interpreter path so the shell expands nothing in it', { skip: process.platform === 'win32' && 'sh' }, () => {
  const home = tmpHome();
  const weird = path.join(home, "it's $HOME `x`");
  pt.installShims({ bundle: fakeBundle('/b', path.join(weird, 'python3')), home, platform: 'linux', pathEnv: '' });
  const text = fs.readFileSync(path.join(home, '.klaussy', 'bin', 'klaussy'), 'utf8');
  const out = require('child_process').execFileSync('sh', ['-c', `set -- ; f() { printf '%s' "$1"; }; ${text.split('\n')[2].replace(/^exec /, 'f ')}`]).toString();
  assert.equal(out, path.join(weird, 'python3'));
});
