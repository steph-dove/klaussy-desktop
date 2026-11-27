require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build, VENDOR } = require('../../scripts/build-web-ui');
const pages = require('../../web/pages');
const { PAGES } = require('../../web/window-policy');

const ROOT = path.join(__dirname, '..', '..');
const RELEASE = { version: '1.2.3', url: 'https://github.com/o/r/releases/download/helper-v1.2.3', sha256: { 'linux-x64': 'a'.repeat(64) } };

test('the build carries every ../node_modules file a renderer page loads', () => {
  const refs = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'renderer'))) {
    if (!/\.(html|js)$/.test(f)) continue;
    for (const m of fs.readFileSync(path.join(ROOT, 'renderer', f), 'utf8').matchAll(/\.\.\/(node_modules\/[\w@./-]+)/g)) refs.add(m[1]);
  }
  for (const ref of refs) {
    assert.ok(VENDOR.some((v) => (v.endsWith('/') ? ref.startsWith(v) : ref === v)), `${ref} isn't in VENDOR`);
  }
});

test('hosted pages: the marked bridge first, the helper in connect-src, an integrity hash that matches', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-ui-'));
  try {
    build(out, { release: RELEASE });
    assert.match(fs.readFileSync(path.join(out, 'install.sh'), 'utf8'), /\nVERSION='1\.2\.3'\n/);
    for (const page of PAGES) {
      const html = fs.readFileSync(path.join(out, 'renderer', page), 'utf8');
      assert.match(html, /<script src="\.\.\/web\/bridge\.js" integrity="sha384-[^"]+" data-hosted="1"><\/script>/, page);
      assert.match(html, new RegExp(`connect-src 'self' ${pages.HELPER_CONNECT.replace(/[.*]/g, '\\$&')}`), page);
      for (const m of html.matchAll(/(?:src|href)="([^"]+)" integrity="([^"]+)"/g)) {
        const body = fs.readFileSync(path.join(out, 'renderer', m[1]));
        assert.strictEqual(m[2], 'sha384-' + crypto.createHash('sha384').update(body).digest('base64'), `${page}: ${m[1]}`);
      }
    }
    assert.match(fs.readFileSync(path.join(out, 'web', 'preload.js'), 'utf8'), /window\.__maussianProcess\);\n$/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('the helper’s pages are unmarked and keep connect-src as it is', () => {
  const html = pages.injectBridge(fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8'));
  assert.match(html, /<script src="\.\.\/web\/bridge\.js"><\/script>/);
  assert.ok(!html.includes(pages.HELPER_CONNECT));
});
