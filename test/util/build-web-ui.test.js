require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build, VENDOR } = require('../../scripts/build-web-ui');
const pages = require('../../web/pages');
const { cspProblems } = require('../../scripts/check-hosted-csp');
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

test('hosted pages: the marked bridge first, no CSP <meta> tag (the CDN sends it), an integrity hash that matches', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-ui-'));
  try {
    build(out, { release: RELEASE });
    assert.match(fs.readFileSync(path.join(out, 'install.sh'), 'utf8'), /\nVERSION='1\.2\.3'\n/);
    for (const page of PAGES) {
      const html = fs.readFileSync(path.join(out, 'renderer', page), 'utf8');
      assert.match(html, /<script src="\.\.\/web\/bridge\.js" integrity="sha384-[^"]+" data-hosted="1" data-helper-release="1\.2\.3"><\/script>/, page);
      // A CSP <meta> tag makes Chrome load the scripts one by one (web/pages.js).
      assert.ok(!/http-equiv="Content-Security-Policy"/i.test(html), page);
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
  // No CDN header covers 127.0.0.1, so the helper's pages keep their own CSP.
  assert.match(html, /<meta http-equiv="Content-Security-Policy"/);
});

test('the hosted build takes out a CSP meta tag however it is written', () => {
  for (const tag of [
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">',
    "<meta content=\"default-src 'self'\" http-equiv='content-security-policy'>",
    '<meta http-equiv=Content-Security-Policy content="x">',
  ]) {
    const out = pages.injectBridge(`<head>${tag}<title>t</title></head>`, { hosted: true });
    assert.ok(!/content-security-policy/i.test(out), tag);
  }
  assert.throws(() => pages.injectBridge('<head><title>t</title></head>', { hosted: true }), /no CSP <meta> tag/);
});

test('the CDN header check wants the helper in connect-src and the locked-down directives, in any order', () => {
  const good = "default-src 'self'; script-src 'self'; connect-src ws://127.0.0.1:* 'self' http://127.0.0.1:*; "
    + "object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  assert.deepStrictEqual(cspProblems(good), []);
  assert.deepStrictEqual(cspProblems(''), ['no Content-Security-Policy header']);
  assert.deepStrictEqual(cspProblems(good.replace(' ws://127.0.0.1:*', '')), ['connect-src lacks ws://127.0.0.1:*']);
  assert.deepStrictEqual(cspProblems(good.replace("frame-ancestors 'none'", "frame-ancestors *")), ["frame-ancestors isn't 'none'"]);
  assert.deepStrictEqual(cspProblems(good.replace("script-src 'self'; ", '')), ['no script-src']);
});

test('every browser page gets the Maussian icon for its tab, and it resolves to a PNG beside the page', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-web-ui-icon-'));
  try {
    build(out, { release: RELEASE });
    for (const page of PAGES) {
      const html = fs.readFileSync(path.join(out, 'renderer', page), 'utf8');
      const links = [...html.matchAll(/<link rel="icon"[^>]*href="([^"]+)"/g)];
      assert.strictEqual(links.length, 1, page);
      const icon = path.join(out, 'renderer', links[0][1]);
      assert.ok(fs.readFileSync(icon).subarray(0, 8).equals(PNG), `${page}: ${links[0][1]} is a PNG`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
  // The helper's own pages get it too; the source pages (the desktop app) don't.
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
  assert.ok(!src.includes('rel="icon"'));
  assert.ok(pages.injectBridge(src).includes(pages.ICON_TAG));
});
