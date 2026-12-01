require('../setup');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fpt = require('../../scripts/fetch-python-tools');
const manifest = require('../../scripts/python-tools/manifest.json');

test('every platform the app ships for has a pinned runtime', () => {
  for (const key of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']) {
    const t = manifest.python.targets[key];
    assert.ok(t, key);
    assert.match(t.sha256, /^[0-9a-f]{64}$/);
    assert.match(t.url, /^https:\/\/github\.com\/astral-sh\/python-build-standalone\/releases\/download\//);
  }
});

test('the lock pins every package by hash', () => {
  const lock = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'python-tools', 'requirements.txt'), 'utf8');
  for (const pkg of manifest.packages) assert.match(lock, new RegExp(`^${pkg}==`, 'm'));
  const reqs = lock.split('\n').filter((l) => /^[a-z]/i.test(l));
  assert.ok(reqs.length > 2);
  for (const r of reqs) assert.match(r, /==\S+.*\\$/, `${r} is pinned with hashes following`);
});

test('console scripts come only from their own section', () => {
  const text = '[gui_scripts]\nnope = x:y\n\n[console_scripts]\nklaussy = klaussy.cli:main\n# note\nklaussy-hook=klaussy._hooklauncher:main\n';
  assert.deepEqual(fpt.parseConsoleScripts(text), { klaussy: 'klaussy.cli:main', 'klaussy-hook': 'klaussy._hooklauncher:main' });
});

test('installed versions and scripts are read from dist-info', () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.mkdirSync(path.join(site, 'mauss-0.47.0.dist-info'));
  fs.writeFileSync(path.join(site, 'mauss-0.47.0.dist-info', 'entry_points.txt'), '[console_scripts]\nklaussy = klaussy.cli:main\n');
  fs.mkdirSync(path.join(site, 'maussian_repo_conventions-1.10.0.dist-info'));
  const r = fpt.readInstalled(site, ['mauss', 'maussian-repo-conventions']);
  assert.deepEqual(r.versions, { mauss: '0.47.0', 'maussian-repo-conventions': '1.10.0' });
  assert.deepEqual(r.scripts, { klaussy: 'klaussy.cli:main' });
  assert.throws(() => fpt.readInstalled(site, ['missing-pkg']), /missing-pkg is not installed/);
});

test('the stamp moves when the runtime, the lock or the build script does', () => {
  const a = fpt.bundleStamp('m1', 'l1', 's1');
  assert.notEqual(a, fpt.bundleStamp('m2', 'l1', 's1'));
  assert.notEqual(a, fpt.bundleStamp('m1', 'l2', 's1'));
  assert.notEqual(a, fpt.bundleStamp('m1', 'l1', 's2'));
  assert.equal(a, fpt.bundleStamp('m1', 'l1', 's1'));
});

test('a bundle whose stamp matches is not rebuilt', async () => {
  const destRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pytools-'));
  const dir = path.join(__dirname, '..', '..', 'scripts', 'python-tools');
  const stamp = fpt.bundleStamp(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8'));
  fs.mkdirSync(path.join(destRoot, 'linux-x64'));
  fs.writeFileSync(path.join(destRoot, 'linux-x64', 'tools.json'), JSON.stringify({ stamp }));
  const dest = await fpt.buildBundle({
    platform: 'linux', arch: 'x64', destRoot, log: () => {},
    fetchImpl: () => { throw new Error('should not fetch'); },
    run: () => { throw new Error('should not run'); },
  });
  assert.equal(dest, path.join(destRoot, 'linux-x64'));
});

test('an unpinned target fails the build', async () => {
  await assert.rejects(fpt.buildBundle({ platform: 'linux', arch: 'arm64', destRoot: os.tmpdir(), log: () => {} }), /no runtime pinned for linux-arm64/);
});

test('a runtime whose hash is wrong never gets unpacked', async () => {
  const destRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pytools-'));
  const fetchImpl = async () => new Response('not the runtime');
  let ran = false;
  await assert.rejects(fpt.buildBundle({
    platform: 'linux', arch: 'x64', destRoot, fetchImpl, log: () => {}, delays: [],
    run: () => { ran = true; },
  }), /sha256 mismatch/);
  assert.equal(ran, false);
  assert.deepEqual(fs.readdirSync(path.join(destRoot, 'downloads')), [], 'no partial file left behind');
});

test('beforePack refuses a cross-platform build', async () => {
  const other = process.platform === 'win32' ? 'linux' : 'win32';
  await assert.rejects(fpt({ electronPlatformName: other, arch: 1 }), new RegExp(`build ${other} on ${other}, not on ${process.platform}`));
});
