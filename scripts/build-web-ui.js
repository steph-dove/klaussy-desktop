#!/usr/bin/env node
// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Builds the hosted UI: the renderer pages as web/helper.js serves them, but
// static, for desktop.maussian.ai/desktop/ (CI deploys it, .github/workflows/web-ui.yml).
// The pages talk to the helper on 127.0.0.1 (web/bridge.js, hosted mode).
//
//   node scripts/build-web-ui.js [outDir]     default: dist-web
//
// Every <script src> and stylesheet <link> in a page gets an integrity hash,
// so a changed file on the CDN is refused rather than run.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pages = require('../web/pages');
const { PAGES } = require('../web/window-policy');
const { readRelease, renderInstaller } = require('./helper-release');

const ROOT = path.join(__dirname, '..');

// What the pages load from outside renderer/. Keep in step with the renderer's
// ../node_modules/ references (test/util/build-web-ui.test.js checks).
const VENDOR = [
  'node_modules/@xterm/xterm/lib/xterm.js',
  'node_modules/@xterm/xterm/css/xterm.css',
  'node_modules/@xterm/addon-fit/lib/addon-fit.js',
  'node_modules/@xterm/addon-search/lib/addon-search.js',
  'node_modules/@xterm/addon-web-links/lib/addon-web-links.js',
  'node_modules/@xterm/addon-webgl/lib/addon-webgl.js',
  'node_modules/@xterm/addon-unicode11/lib/addon-unicode11.js',
  'node_modules/dompurify/dist/purify.min.js',
  'node_modules/highlight.js/styles/vs2015.min.css',
  'node_modules/markdown-it/dist/markdown-it.min.js',
  // The AMD loader pulls the rest of Monaco in from here at run time.
  'node_modules/monaco-editor/min/',
  'icon.png',
  'brand-mark.png',
];

function copy(rel, out) {
  const from = path.join(ROOT, rel);
  if (!fs.existsSync(from)) throw new Error(`missing ${rel}; run npm ci first`);
  fs.cpSync(from, path.join(out, rel), { recursive: true });
}

function sri(file) {
  return 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(file)).digest('base64');
}

// Adds integrity="" to each local <script src> and <link rel="stylesheet">.
function withIntegrity(html, pageDir) {
  return html.replace(/<(script|link)\b([^>]*?)\s(src|href)="([^"]+)"([^>]*)>/g, (tag, name, before, attr, ref, after) => {
    if (/^[a-z]+:|^\/\//i.test(ref) || /\sintegrity=/.test(tag)) return tag;
    if (name === 'link' && !/rel="stylesheet"/.test(tag)) return tag;
    const file = path.join(pageDir, ref.split(/[?#]/)[0]);
    if (!fs.existsSync(file)) throw new Error(`a page loads ${ref}, which the build doesn't have`);
    return `<${name}${before} ${attr}="${ref}" integrity="${sri(file)}"${after}>`;
  });
}

// release: the helper release for the installer; web/helper-release.json by default.
function build(out, { release = readRelease() } = {}) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(path.join(ROOT, 'renderer'), path.join(out, 'renderer'), {
    recursive: true,
    filter: (src) => !src.endsWith('.html'),
  });
  for (const rel of VENDOR) copy(rel, out);
  fs.mkdirSync(path.join(out, 'web'));
  for (const f of ['bridge.js', 'loading.js']) fs.copyFileSync(path.join(ROOT, 'web', f), path.join(out, 'web', f));
  fs.writeFileSync(path.join(out, 'web/preload.js'), pages.wrapPreload(fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8')));
  const pageDir = path.join(out, 'renderer');
  for (const page of PAGES) {
    const html = pages.injectBridge(fs.readFileSync(path.join(ROOT, 'renderer', page), 'utf8'), { hosted: true, helperRelease: release.version });
    fs.writeFileSync(path.join(pageDir, page), withIntegrity(html, pageDir));
  }
  // At desktop.maussian.ai/desktop/install.sh, where the connect card points.
  fs.writeFileSync(path.join(out, 'install.sh'), renderInstaller(fs.readFileSync(path.join(ROOT, 'web/install.sh'), 'utf8'), release));
  return out;
}

if (require.main === module) {
  const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist-web'));
  try {
    build(out);
  } catch (err) {
    console.error(`build-web-ui: ${err.message}`);
    process.exit(1);
  }
  console.log(`Built the hosted UI in ${out}`);
}

module.exports = { build, withIntegrity, VENDOR };
