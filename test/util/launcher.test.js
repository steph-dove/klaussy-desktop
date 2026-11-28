require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const LAUNCHER = path.join(__dirname, '..', '..', 'web', 'launcher', 'maussian');

test('uninstall refuses a folder that isn’t a Maussian install', { skip: process.platform === 'win32' }, () => {
  // From the repo, the launcher's "install" is web/, which has none of an install's files.
  const r = spawnSync('sh', [LAUNCHER, 'uninstall'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /doesn't look like a Maussian install; not removing it/);
});

test('an unknown command prints the usage and fails', { skip: process.platform === 'win32' }, () => {
  const r = spawnSync('sh', [LAUNCHER, 'frobnicate'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage: maussian <command>/);
});

const fs = require('fs');
const os = require('os');

// An install as the archive lays it out, with a node that answers --stop and
// stub launchctl/systemctl on PATH. The folder name has a space and a %.
function fakeInstall(t, { launchctl = 'exit 0' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-launcher-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'ma%h dir');
  const home = path.join(dir, 'home');
  const stubs = path.join(dir, 'stubs');
  for (const d of ['bin', 'node/bin', 'app/web']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.mkdirSync(home);
  fs.mkdirSync(stubs);
  fs.copyFileSync(LAUNCHER, path.join(root, 'bin', 'maussian'));
  fs.chmodSync(path.join(root, 'bin', 'maussian'), 0o755);
  fs.writeFileSync(path.join(root, 'node', 'bin', 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'app', 'web', 'helper.js'), '');
  fs.writeFileSync(path.join(root, 'VERSION'), '0.0.0\n');
  fs.writeFileSync(path.join(stubs, 'launchctl'), `#!/bin/sh\n${launchctl}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(stubs, 'systemctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const run = (args, env = {}) => spawnSync('sh', [path.join(root, 'bin', 'maussian'), ...args], {
    encoding: 'utf8', env: { ...process.env, HOME: home, XDG_CONFIG_HOME: '', XDG_STATE_HOME: '', PATH: `${stubs}:${process.env.PATH}`, ...env },
  });
  return { root, home, run };
}

test('the systemd unit escapes % and $ in its paths and logs without append:', { skip: process.platform === 'win32' }, (t) => {
  const { home, run } = fakeInstall(t);
  const r = run(['autostart', 'on'], { MAUSSIAN_TEST_OS: 'Linux' });
  assert.equal(r.status, 0, r.stderr);
  const unit = fs.readFileSync(path.join(home, '.config', 'systemd', 'user', 'maussian.service'), 'utf8');
  const exec = unit.split('\n').find((l) => l.startsWith('ExecStart='));
  assert.ok(exec.includes('"$$0" run --background >>"$$1"'), exec);
  assert.ok(exec.includes('/ma%%h dir/bin/maussian"'), exec);
  assert.ok(!/StandardOutput=append:/.test(unit));
});

test('autostart reports a failed launchctl bootstrap', { skip: process.platform !== 'darwin' }, (t) => {
  const { run } = fakeInstall(t, { launchctl: 'case $1 in print) exit 0 ;; bootstrap) exit 5 ;; *) exit 0 ;; esac' });
  const r = run(['autostart', 'on']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /launchctl bootstrap failed/);
});

test('uninstall stops it, removes its own folder and says so', { skip: process.platform === 'win32' }, (t) => {
  const { root, run } = fakeInstall(t);
  const r = run(['uninstall']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed Maussian/);
  assert.ok(!fs.existsSync(root));
});

test('update runs the hosted installer into this folder, keeps autostart, and restarts without opening a tab', { skip: process.platform === 'win32' }, (t) => {
  const { root, home, run } = fakeInstall(t);
  const dir = path.dirname(root);
  const record = path.join(dir, 'record');
  // The "hosted installer": writes down what it was told.
  const installer = path.join(dir, 'install.sh');
  fs.writeFileSync(installer, `echo "home=$MAUSSIAN_HOME autostart=$MAUSSIAN_AUTOSTART nostart=$MAUSSIAN_NO_START" >> '${record}'\n`);
  // A node that says it's up, and how it was started.
  fs.writeFileSync(path.join(root, 'node', 'bin', 'node'), `#!/bin/sh\necho "args=$*" >> '${record}'\necho "Maussian is running on this computer."\n`, { mode: 0o755 });
  const agent = path.join(home, 'Library', 'LaunchAgents', 'ai.maussian.helper.plist');
  fs.mkdirSync(path.dirname(agent), { recursive: true });
  fs.writeFileSync(agent, '');
  const r = run(['update', '--yes'], { MAUSSIAN_INSTALL_URL: `file://${installer}`, MAUSSIAN_TEST_OS: 'Darwin' });
  assert.equal(r.status, 0, r.stderr);
  const lines = fs.readFileSync(record, 'utf8').trim().split('\n');
  assert.equal(lines[0], `home=${root} autostart=1 nostart=1`);
  assert.match(lines[1], /args=.*helper\.js --installed --hosted --background$/);
});

test('update keeps autostart off when it was off, and stops if the installer fails', { skip: process.platform === 'win32' }, (t) => {
  const { root, run } = fakeInstall(t);
  const dir = path.dirname(root);
  const record = path.join(dir, 'record');
  const installer = path.join(dir, 'install.sh');
  fs.writeFileSync(installer, `echo "autostart=$MAUSSIAN_AUTOSTART" >> '${record}'\nexit 1\n`);
  const r = run(['update', '-y'], { MAUSSIAN_INSTALL_URL: `file://${installer}`, MAUSSIAN_TEST_OS: 'Linux' });
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(record, 'utf8').trim(), 'autostart=0');
  // What's installed is started again rather than left stopped.
  assert.match(r.stderr, /The update didn't finish; starting the Maussian that's installed/);
  assert.match(r.stdout, /Starting Maussian/);
});

test('update says so when the installer can’t be downloaded, and rejects options it doesn’t know', { skip: process.platform === 'win32' }, (t) => {
  const { root, run } = fakeInstall(t);
  let r = run(['update', '--yes'], { MAUSSIAN_INSTALL_URL: `file://${path.dirname(root)}/no-such-installer.sh` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Couldn't download the installer/);
  r = run(['update', '--force']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown option --force/);
});

test('update without a terminal to ask in, and without --yes, changes nothing', { skip: process.platform === 'win32' }, (t) => {
  const { root, home } = fakeInstall(t);
  // detached: a new session, so there's no /dev/tty to ask in.
  const r = spawnSync('sh', [path.join(root, 'bin', 'maussian'), 'update'], {
    encoding: 'utf8', detached: true, env: { ...process.env, HOME: home, MAUSSIAN_INSTALL_URL: 'file:///nonexistent' },
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Run it with --yes to go ahead/);
});

// The helper drops an inherited GH_TOKEN only with --installed (web/helper.js),
// so every way the launcher starts it must pass that.
test('the launcher always starts the helper as installed', { skip: process.platform === 'win32' }, (t) => {
  const { root, run } = fakeInstall(t);
  const record = path.join(path.dirname(root), 'args');
  fs.writeFileSync(path.join(root, 'node', 'bin', 'node'), `#!/bin/sh\necho "$*" >> '${record}'\necho "Maussian is running on this computer."\n`, { mode: 0o755 });
  for (const args of [['run', '--background'], ['start'], ['status'], ['stop']]) {
    const r = run(args, { GH_TOKEN: 'from-the-terminal' });
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
  }
  for (const line of fs.readFileSync(record, 'utf8').trim().split('\n')) {
    assert.match(line, /helper\.js --installed\b/, line);
  }
});
