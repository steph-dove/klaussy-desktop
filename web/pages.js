// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// How a renderer page becomes a browser page, shared by web/helper.js (which
// serves it from 127.0.0.1) and scripts/build-web-ui.js (which builds the
// hosted UI for desktop.maussian.ai), so the two can't drift apart.

// The bridge and the wrapped preload go ahead of the page's own scripts, which
// expect window.klaus to exist when they run; the loading screen (web/loading.js)
// goes ahead of both. Relative, because the pages sit
// at <base>renderer/<page> in both: / on the helper, /desktop/ when hosted.
const BRIDGE_TAGS = '<script src="../web/bridge.js"></script><script src="../web/preload.js"></script>';
// The tab's icon (renderer/favicon.png, beside the pages). Only browser pages
// get it: the desktop app's windows don't have a tab.
const ICON_TAG = '<link rel="icon" type="image/png" href="favicon.png">';

// What the hosted page's CSP must add to connect-src to reach the helper. The
// hosted CSP is an HTTP header, set by the CDN (klaussy-cloud
// infra/app/desktop_ui.tf), not the pages' <meta> tag: with a CSP <meta> tag,
// Chrome fetches the page's 70-odd scripts one at a time instead of together,
// so the page took about 15 s to load over the network rather than 3. The
// header is the same policy or stricter, and both would be enforced anyway.
const HELPER_CONNECT = 'http://127.0.0.1:* ws://127.0.0.1:*';
// Any attribute order or quoting; a CSP value never holds a '>'.
const CSP_META = /\s*<meta\b[^>]*\bhttp-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi;

// helperRelease: the newest helper version released (hosted only), so the
// page can tell an older helper there's an update.
function injectBridge(html, { hosted = false, helperRelease = '' } = {}) {
  const BRIDGE = '<script src="../web/bridge.js">';
  if (!BRIDGE_TAGS.includes(BRIDGE)) throw new Error('BRIDGE_TAGS has no bridge tag to mark');
  if (helperRelease && !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(helperRelease)) throw new Error(`bad helper release ${helperRelease}`);
  const marks = hosted ? ` data-hosted="1"${helperRelease ? ` data-helper-release="${helperRelease}"` : ''}` : '';
  const tags = BRIDGE_TAGS.replace(BRIDGE, `<script src="../web/bridge.js"${marks}>`);
  // The loading screen goes first and counts every script tag on the page,
  // its own and the bridge's included, for its progress bar.
  const LOADING = '<script src="../web/loading.js" data-scripts="0"></script>';
  let out = html.replace('<title>', `${LOADING}${tags}${ICON_TAG}\n  <title>`);
  const scripts = (out.match(/<script\b[^>]*\ssrc=/g) || []).length;
  out = out.replace(LOADING, LOADING.replace('data-scripts="0"', `data-scripts="${scripts}"`));
  if (hosted) {
    const stripped = out.replace(CSP_META, '');
    if (stripped === out) throw new Error('page has no CSP <meta> tag to take out');
    out = stripped;
  }
  return out;
}

// preload.js expects require('electron') and process. The bridge provides
// both: __maussianRequire, and __maussianProcess with the helper's platform
// once the tab is bound.
function wrapPreload(src) {
  return `(function (require, process) {\n${src}\n})(window.__maussianRequire, window.__maussianProcess);\n`;
}

module.exports = { injectBridge, wrapPreload, HELPER_CONNECT, ICON_TAG };
