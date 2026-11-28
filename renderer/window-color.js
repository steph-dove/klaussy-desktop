// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Applies this window's accent color (set via Preferences → Window). The color
// shows as a thin top strip plus a subtle sidebar-header tint, so multiple
// windows are easy to tell apart. Source of truth lives in main; we just fetch
// our own on load and react to live changes.
(function () {
  // Text that reads on the window color: dark on a light color, light on a
  // dark one (WCAG relative luminance). Anything but #rgb/#rrggbb gets light.
  function textOn(color) {
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color).trim());
    if (!m) return '#ffffff';
    var hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    var lin = [0, 2, 4].map(function (i) {
      var c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    var lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    // The flip point where white and near-black give the same contrast.
    return lum > 0.18 ? '#0b0f19' : '#ffffff';
  }

  function apply(color) {
    var root = document.documentElement;
    if (color) {
      root.style.setProperty('--window-color', color);
      root.style.setProperty('--window-color-text', textOn(color));
      document.body.classList.add('has-window-color');
    } else {
      root.style.removeProperty('--window-color');
      root.style.removeProperty('--window-color-text');
      document.body.classList.remove('has-window-color');
    }
  }

  if (!window.klaus || !window.klaus.ui || !window.klaus.ui.getWindowColor) return;

  // The app paints its own full-width top bar (this class reserves the space)
  // on macOS, which uses a hidden-inset native title bar (main/state/windows.js),
  // and in any browser (web/bridge.js sets __maussianProcess), where a tab has
  // no native title bar on any OS. The bar holds the account switcher
  // (account-switcher.js). The desktop app elsewhere keeps the native frame and
  // a thin color strip, with no switcher.
  if (window.klaus.ui.platform === 'darwin' || window.__maussianProcess) {
    document.body.classList.add('custom-titlebar');
  }

  window.klaus.ui.getWindowColor().then(apply).catch(function () {});
  window.klaus.ui.onWindowColorChanged(apply);
})();
