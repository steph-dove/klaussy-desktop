require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseArgs, PLATFORMS, WEB_FILES, UI_ONLY } = require('../../scripts/build-helper');

const ROOT = path.join(__dirname, '..', '..');

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : [];
  });
}

test('the archive carries every web/ file the helper loads', () => {
  const pending = ['helper.js'];
  const seen = new Set();
  while (pending.length) {
    const f = pending.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
    for (const m of src.matchAll(/require(?:\.resolve)?\('\.\/([\w-]+)'\)/g)) pending.push(`${m[1]}.js`);
  }
  for (const f of seen) assert.ok(WEB_FILES.includes(f), `web/${f} is loaded by the helper but not in WEB_FILES`);
});

test('nothing the main process loads is dropped as UI-only', () => {
  const files = [path.join(ROOT, 'main.js'), path.join(ROOT, 'lsp-manager.js'), ...jsFiles(path.join(ROOT, 'main'))];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const pkg of UI_ONLY) {
      assert.ok(!new RegExp(`require\\(['"]${pkg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(/|['"])`).test(src),
        `${path.relative(ROOT, file)} requires ${pkg}, which the archive leaves out`);
    }
  }
});

test('platform and output arguments', () => {
  assert.strictEqual(parseArgs(['--platform', 'linux-arm64']).platform, 'linux-arm64');
  assert.ok(path.isAbsolute(parseArgs(['--out', 'x']).out));
  assert.throws(() => parseArgs(['--platform', 'win32-x64']), /platform must be one of/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  assert.deepStrictEqual(PLATFORMS, ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']);
});

test('no package the archive keeps depends on one it drops as UI-only', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const dropped = (key) => UI_ONLY.some((pkg) => key === `node_modules/${pkg}` || key.startsWith(`node_modules/${pkg}/`));
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key || entry.dev || dropped(key)) continue;
    for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
      assert.ok(!UI_ONLY.includes(dep), `${key} depends on ${dep}, which the archive leaves out`);
    }
  }
});
