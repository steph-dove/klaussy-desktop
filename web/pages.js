// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// How a renderer page becomes a browser page, shared by web/helper.js (which
// serves it from 127.0.0.1) and scripts/build-web-ui.js (which builds the
// hosted UI for desktop.maussian.ai), so the two can't drift apart.

// The bridge and the wrapped preload go ahead of the page's own scripts, which
// expect window.klaus to exist when they run. Relative, because the pages sit
// at <base>renderer/<page> in both: / on the helper, /desktop/ when hosted.
const BRIDGE_TAGS = '<script src="../web/bridge.js"></script><script src="../web/preload.js"></script>';

// The hosted page reaches the helper on 127.0.0.1, which its CSP's
// connect-src 'self' would refuse.
const HELPER_CONNECT = 'http://127.0.0.1:* ws://127.0.0.1:*';

function injectBridge(html, { hosted = false } = {}) {
  const BRIDGE = '<script src="../web/bridge.js">';
  if (!BRIDGE_TAGS.includes(BRIDGE)) throw new Error('BRIDGE_TAGS has no bridge tag to mark');
  const tags = hosted ? BRIDGE_TAGS.replace(BRIDGE, '<script src="../web/bridge.js" data-hosted="1">') : BRIDGE_TAGS;
  let out = html.replace('<title>', `${tags}\n  <title>`);
  if (hosted) {
    const csp = /(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src 'self')/;
    if (!csp.test(out)) throw new Error('page has no connect-src \'self\' to extend');
    out = out.replace(csp, `$1 ${HELPER_CONNECT}`);
  }
  return out;
}

// preload.js expects require('electron') and process. The bridge provides
// both: __maussianRequire, and __maussianProcess with the helper's platform
// once the tab is bound.
function wrapPreload(src) {
  return `(function (require, process) {\n${src}\n})(window.__maussianRequire, window.__maussianProcess);\n`;
}

module.exports = { injectBridge, wrapPreload, HELPER_CONNECT };
