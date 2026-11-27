require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { renderInstaller, readRelease } = require('../../scripts/helper-release');
const { findArchives, nextManifest, releaseAssets, planUploads, sourceUrl, createArgs } = require('../../scripts/release-helper');

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATE = fs.readFileSync(path.join(ROOT, 'web', 'install.sh'), 'utf8');
const skip = process.platform === 'win32';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const RELEASE = { version: '1.2.3', url: 'https://github.com/o/r/releases/download/helper-v1.2.3', sha256: { 'linux-x64': 'a'.repeat(64) } };

// ---- the release record -----------------------------------------------------------

test('the release is written into the installer', () => {
  const out = renderInstaller(TEMPLATE, RELEASE);
  assert.match(out, /\nVERSION='1\.2\.3'\nBASE='https:\/\/github\.com\/o\/r\/releases\/download\/helper-v1\.2\.3'\nSUMS='linux-x64 a{64}'\n/);
  assert.ok(!out.includes('@@RELEASE@@'));
});

test('a release value that could break out of its quotes is refused', () => {
  assert.throws(() => renderInstaller(TEMPLATE, { ...RELEASE, url: "https://evil.example/x'; rm -rf ~" }), /must be a GitHub release/);
  assert.throws(() => renderInstaller(TEMPLATE, { ...RELEASE, version: "1'" }), /bad helper version/);
  assert.throws(() => renderInstaller(TEMPLATE, { ...RELEASE, sha256: { 'linux-x64': 'nope' } }), /bad sha256/);
  assert.throws(() => renderInstaller(TEMPLATE, { ...RELEASE, sha256: { 'win32-x64': 'a'.repeat(64) } }), /unknown helper platform/);
  assert.throws(() => renderInstaller(TEMPLATE, { ...RELEASE, sha256: {} }), /lists no archives/);
});

test('the UI build refuses an empty or unreadable release file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-release-file-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'helper-release.json');
  fs.writeFileSync(file, '{"version": "", "url": "", "sha256": {}}');
  assert.throws(() => readRelease(file), /has no helper release, so the installer would have nothing to install/);
  fs.writeFileSync(file, '{"version": ');
  assert.throws(() => readRelease(file), /can't read helper-release\.json/);
  fs.writeFileSync(file, JSON.stringify(RELEASE));
  assert.deepStrictEqual(readRelease(file), RELEASE);
});

test('the release script keeps platforms of the same version and drops an older version’s', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  assert.deepStrictEqual(nextManifest({ version: '1.0.0', sha256: { 'linux-x64': a } }, '1.0.0', 'u', { 'darwin-arm64': b }).sha256,
    { 'linux-x64': a, 'darwin-arm64': b });
  assert.deepStrictEqual(nextManifest({ version: '0.9.0', sha256: { 'linux-x64': a } }, '1.0.0', 'u', { 'darwin-arm64': b }).sha256,
    { 'darwin-arm64': b });
});

test('the release script refuses an archive that doesn’t match its .sha256', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'maussian-helper-1.0.0-linux-x64.tar.gz');
  fs.writeFileSync(file, 'archive');
  fs.writeFileSync(`${file}.sha256`, `${sha(Buffer.from('archive'))}  x\n`);
  assert.deepStrictEqual(Object.keys(findArchives(dir, '1.0.0')), ['linux-x64']);
  fs.writeFileSync(file, 'changed');
  assert.throws(() => findArchives(dir, '1.0.0'), /doesn't match its \.sha256/);
});

test('only a 404 counts as no release; other gh failures stop the release', () => {
  const failing = (stderr) => () => { throw Object.assign(new Error('Command failed'), { stderr }); };
  assert.strictEqual(releaseAssets('o/r', 't', failing('gh: Not Found (HTTP 404)\n')), null);
  assert.throws(() => releaseAssets('o/r', 't', failing('HTTP 401: Bad credentials\n')), /couldn't read o\/r t: HTTP 401/);
  const listed = JSON.stringify({ assets: [{ name: 'a.tar.gz', digest: `sha256:${'a'.repeat(64)}` }] });
  assert.deepStrictEqual(releaseAssets('o/r', 't', () => listed), { 'a.tar.gz': 'a'.repeat(64) });
});

test('a rerun uploads what’s missing, skips what’s the same and refuses what differs', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const archives = {
    'linux-x64': { file: '/d/maussian-helper-1.0.0-linux-x64.tar.gz', sum: a },
    'darwin-arm64': { file: '/d/maussian-helper-1.0.0-darwin-arm64.tar.gz', sum: b },
  };
  assert.deepStrictEqual(planUploads(archives, {}, false), ['linux-x64', 'darwin-arm64']);
  assert.deepStrictEqual(planUploads(archives, { 'maussian-helper-1.0.0-linux-x64.tar.gz': a }, false), ['darwin-arm64']);
  const changed = { 'maussian-helper-1.0.0-linux-x64.tar.gz': b };
  assert.throws(() => planUploads(archives, changed, false), /already has different archives for linux-x64/);
  assert.deepStrictEqual(planUploads(archives, changed, true), ['linux-x64', 'darwin-arm64']);
});

test('the release is created as a prerelease whose notes link the source commit', () => {
  assert.strictEqual(sourceUrl('https://github.com/Maussian/maussian-desktop.git\n'), 'https://github.com/Maussian/maussian-desktop');
  assert.strictEqual(sourceUrl('git@github.com:Maussian/maussian-desktop.git'), 'https://github.com/Maussian/maussian-desktop');
  assert.throws(() => sourceUrl('https://example.com/x.git'), /isn't a GitHub repo/);
  const args = createArgs({ repo: 'o/r', tag: 'helper-v1.0.0', version: '1.0.0', source: 'https://github.com/M/d', head: 'abc123' });
  assert.deepStrictEqual(args.slice(0, 6), ['release', 'create', 'helper-v1.0.0', '--repo', 'o/r', '--prerelease']);
  assert.ok(!args.includes('--target'), 'a source commit is no tag target in the release repo');
  assert.match(args[args.indexOf('--notes') + 1], /built from https:\/\/github\.com\/M\/d\/commit\/abc123\./);
});

// ---- the installer ----------------------------------------------------------------

// A release with one archive laid out as scripts/build-helper.js does, whose
// launcher records what it's asked to do, served from a file:// folder.
// stubs: extra commands put first on PATH (ldd, getconf, ...).
function fakeRelease(t, { platform = 'darwin-arm64', tamper = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-install-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = path.join(dir, 'calls');
  const stage = (into, launcher) => {
    const root = path.join(into, 'maussian');
    for (const d of ['bin', 'node/bin', 'app/web']) fs.mkdirSync(path.join(root, d), { recursive: true });
    fs.writeFileSync(path.join(root, 'bin', 'maussian'), launcher, { mode: 0o755 });
    fs.writeFileSync(path.join(root, 'node', 'bin', 'node'), '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(path.join(root, 'app', 'web', 'helper.js'), '');
    fs.writeFileSync(path.join(root, 'VERSION'), '1.0.0\n');
    return root;
  };
  stage(path.join(dir, 'stage'), `#!/bin/sh\necho "$*" >> '${calls}'\n`);
  const files = path.join(dir, 'files');
  fs.mkdirSync(files);
  const name = `maussian-helper-1.0.0-${platform}.tar.gz`;
  execFileSync('tar', ['-czf', path.join(files, name), '-C', path.join(dir, 'stage'), 'maussian']);
  const sum = sha(fs.readFileSync(path.join(files, name)));
  if (tamper) fs.appendFileSync(path.join(files, name), 'x');
  const script = path.join(dir, 'install.sh');
  fs.writeFileSync(script, renderInstaller(TEMPLATE, {
    version: '1.0.0', url: 'https://github.com/o/r/releases/download/helper-v1.0.0', sha256: { [platform]: sum },
  }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const stubs = path.join(dir, 'stubs');
  fs.mkdirSync(stubs);
  const stub = (cmd, body) => fs.writeFileSync(path.join(stubs, cmd), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const run = (env = {}) => spawnSync('sh', [script], {
    encoding: 'utf8',
    env: {
      ...process.env, HOME: home, PATH: `${stubs}:${process.env.PATH}`, MAUSSIAN_INSTALL_BASE: `file://${files}`,
      MAUSSIAN_TEST_OS: 'Darwin', MAUSSIAN_TEST_ARCH: 'arm64', MAUSSIAN_AUTOSTART: '0', ...env,
    },
  });
  const called = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : []);
  const dest = path.join(home, '.maussian');
  // An install already in place whose launcher does `launcher` (stop fails, say).
  const installed = (launcher, version) => {
    const root = stage(home, launcher);
    fs.writeFileSync(path.join(root, 'VERSION'), `${version}\n`);
    fs.renameSync(root, dest);
  };
  return { home, run, called, dest, stub, installed };
}

test('installs, links ~/.local/bin/maussian and starts it', { skip }, (t) => {
  const { home, run, called, dest } = fakeRelease(t);
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Installed Maussian 1\.0\.0/);
  assert.strictEqual(fs.readFileSync(path.join(dest, 'VERSION'), 'utf8'), '1.0.0\n');
  assert.strictEqual(fs.readlinkSync(path.join(home, '.local', 'bin', 'maussian')), path.join(dest, 'bin', 'maussian'));
  assert.deepStrictEqual(called(), ['start']);
  assert.deepStrictEqual(fs.readdirSync(home).filter((f) => f.startsWith('.maussian-install')), [], 'no leftovers');
});

test('an upgrade stops the old one first, and autostart can be answered up front', { skip }, (t) => {
  const { run, called } = fakeRelease(t);
  assert.equal(run({ MAUSSIAN_NO_START: '1' }).status, 0);
  const r = run({ MAUSSIAN_NO_START: '1', MAUSSIAN_AUTOSTART: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepStrictEqual(called(), ['stop', 'autostart on']);
});

test('an install that won’t stop is left as it was', { skip }, (t) => {
  const { run, dest, called, installed } = fakeRelease(t);
  installed('#!/bin/sh\nexit 1\n', '0.9.0');
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /couldn't stop the Maussian in .*, so nothing was changed/);
  assert.strictEqual(fs.readFileSync(path.join(dest, 'VERSION'), 'utf8'), '0.9.0\n');
  assert.deepStrictEqual(called(), []);
});

test('a download that doesn’t match its checksum installs nothing', { skip }, (t) => {
  const { run, dest } = fakeRelease(t, { tamper: true });
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /doesn't match its checksum, so nothing was installed/);
  assert.ok(!fs.existsSync(dest));
});

test('refuses a folder that isn’t a Maussian install', { skip }, (t) => {
  const { run, dest } = fakeRelease(t);
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, 'notes.txt'), 'mine');
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /isn't a Maussian install/);
  assert.strictEqual(fs.readFileSync(path.join(dest, 'notes.txt'), 'utf8'), 'mine');
});

test('refuses a relative MAUSSIAN_HOME', { skip }, (t) => {
  const r = fakeRelease(t).run({ MAUSSIAN_HOME: 'maussian' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /MAUSSIAN_HOME must be an absolute path/);
});

test('leaves a ~/.local/bin/maussian that belongs to something else, and names the full path', { skip }, (t) => {
  const { home, run, dest } = fakeRelease(t);
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync('/usr/bin/true', path.join(bin, 'maussian'));
  const r = run({ MAUSSIAN_NO_START: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.strictEqual(fs.readlinkSync(path.join(bin, 'maussian')), '/usr/bin/true');
  assert.ok(r.stdout.includes(`Start it with: ${path.join(dest, 'bin', 'maussian')} start`), r.stdout);
});

test('no build for this platform', { skip }, (t) => {
  const r = fakeRelease(t).run({ MAUSSIAN_TEST_OS: 'Linux', MAUSSIAN_TEST_ARCH: 'aarch64' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no build for linux-arm64 yet/);
});

test('an OS other than macOS or Linux', { skip }, (t) => {
  const r = fakeRelease(t).run({ MAUSSIAN_TEST_OS: 'FreeBSD' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /runs on macOS and Linux, not FreeBSD/);
});

test('Linux with too old a glibc, or musl', { skip }, (t) => {
  const { run, stub } = fakeRelease(t, { platform: 'linux-x64' });
  const linux = { MAUSSIAN_TEST_OS: 'Linux', MAUSSIAN_TEST_ARCH: 'x86_64', MAUSSIAN_NO_START: '1' };
  stub('ldd', 'echo "ldd (GNU libc) 2.17"');
  stub('getconf', 'echo "glibc 2.17"');
  let r = run(linux);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs glibc 2\.28 or newer; this computer has 2\.17/);
  stub('getconf', 'echo "glibc 2.31"');
  r = run(linux);
  assert.equal(r.status, 0, r.stderr);
  stub('ldd', 'echo "musl libc (x86_64)"; exit 1');
  r = run(linux);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /uses musl/);
});

test('the template in the repo says it has no release', { skip }, () => {
  const r = spawnSync('sh', [path.join(ROOT, 'web', 'install.sh')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /this copy has no release in it/);
});
