// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The GitHub account switcher in the window's top bar (#window-color-bar):
// which gh account Maussian is using, and a menu to switch to another, sign
// one back in, add one, or open Git accounts for the rest. A switch fires
// 'maussian:gh-account-changed' so views showing an access error can retry.
// Only where the top bar is shown (custom-titlebar: macOS, and every browser);
// window-color.js runs first and sets that class.
(function () {
  'use strict';
  if (!window.klaus || !window.klaus.gh || !window.klaus.gh.listAccounts) return;
  var bar = document.getElementById('window-color-bar');
  if (!bar || !document.body.classList.contains('custom-titlebar')) return;

  var REREAD_MS = 30000; // at most this often on window focus
  var SVG = 'http://www.w3.org/2000/svg';
  var GH_PATH = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94'
    + '-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07'
    + '-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0'
    + ' 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73'
    + '.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function ghMark() {
    var svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', GH_PATH);
    svg.appendChild(p);
    return svg;
  }
  function announce(text) { if (window.A11y && window.A11y.announce) window.A11y.announce(text); }
  function toastError(text) { if (window.toast && window.toast.error) window.toast.error(text); }

  var wrap = el('div', 'topbar-account');
  var button = el('button', 'topbar-account-btn');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  wrap.appendChild(button);
  bar.appendChild(wrap);

  var accounts = [];
  var menu = null;
  var items = [];

  // The pill: the mark, a ⚠ when there's a problem (not color alone), the label.
  function paint(label, warning, aria) {
    button.textContent = '';
    button.appendChild(ghMark());
    if (warning) button.appendChild(el('span', 'topbar-account-warn', '⚠'));
    button.appendChild(el('span', 'topbar-account-name', label));
    button.appendChild(el('span', null, '▾')).setAttribute('aria-hidden', 'true');
    button.classList.toggle('is-warning', !!warning);
    button.setAttribute('aria-label', aria || label);
  }
  function paintAccounts(error) {
    var active = activeAccount();
    if (active) {
      paint('@' + active.username + (active.valid ? '' : ' · signed out'), !active.valid,
        'GitHub account: ' + active.username + (active.valid ? '' : ', signed out') + '. Switch account');
    } else {
      paint(error ? 'GitHub: not set up' : 'Sign in to GitHub', true);
    }
  }
  function activeAccount() { return accounts.filter(function (a) { return a.active; })[0] || null; }

  // A forced read during one in flight waits for it and then reads again, so
  // what comes back is never older than the call.
  var lastRead = 0;
  var reading = null;
  function refresh(force) {
    if (reading) return force ? reading.then(function () { return refresh(true); }) : reading;
    if (!force && Date.now() - lastRead < REREAD_MS) return Promise.resolve();
    lastRead = Date.now();
    reading = Promise.resolve().then(function () { return window.klaus.gh.listAccounts(); }).then(function (r) {
      accounts = (r && r.accounts) || [];
      paintAccounts(r && r.error);
    }, function () {
      paintAccounts('unreadable');
    }).then(function () { reading = null; });
    return reading;
  }

  function changed() {
    var active = activeAccount();
    window.dispatchEvent(new CustomEvent('maussian:gh-account-changed', { detail: { username: active ? active.username : null } }));
  }

  function closeMenu(focusButton) {
    if (!menu) return;
    menu.remove();
    menu = null;
    items = [];
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onOutside, true);
    if (focusButton) button.focus();
  }
  function onOutside(e) { if (menu && !wrap.contains(e.target)) closeMenu(false); }

  // After signing in (for an account whose token expired, or a new one): make
  // that account active if it's the one signed in, and say who's in use either
  // way, since the browser sign-in may have been as someone else.
  function afterLogin(wanted) {
    return refresh(true).then(async function () {
      var target = wanted && accounts.filter(function (a) { return a.username === wanted && a.valid; })[0];
      if (target && !target.active) await switchTo(target);
      var active = activeAccount();
      if (active) announce('Using GitHub as ' + active.username);
      changed();
    });
  }

  async function switchTo(a) {
    if (!a.valid) {
      // gh would switch, but every call after would fail: sign that account in.
      return window.Dialogs.showGhLogin({ onSuccess: function () { afterLogin(a.username); } });
    }
    if (a.active) return;
    var r;
    try {
      r = await window.klaus.gh.switchAccount(a.username);
    } catch (e) {
      r = { error: (e && e.message) || String(e) };
    }
    if (r && r.error) {
      toastError('Couldn’t switch to ' + a.username + ': ' + r.error);
      return refresh(true);
    }
    await refresh(true);
    announce('GitHub account switched to ' + a.username);
    changed();
  }

  function addItem(build, onPick, radio) {
    var item = el('button', 'topbar-account-item');
    item.type = 'button';
    item.setAttribute('role', radio ? 'menuitemradio' : 'menuitem');
    if (radio) item.setAttribute('aria-checked', String(!!radio.checked));
    build(item);
    item.addEventListener('click', function () { closeMenu(true); onPick(); });
    menu.appendChild(item);
    items.push(item);
  }

  function openMenu() {
    menu = el('div', 'topbar-account-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'GitHub accounts');
    if (accounts.length) menu.appendChild(el('div', 'topbar-account-head', 'Use GitHub as'));
    accounts.forEach(function (a) {
      addItem(function (item) {
        item.appendChild(el('span', 'topbar-account-check', a.active ? '✓' : '')).setAttribute('aria-hidden', 'true');
        item.appendChild(el('span', null, a.username));
        if (!a.valid) item.appendChild(el('span', 'topbar-account-note', 'signed out, sign in'));
      }, function () { switchTo(a); }, { checked: a.active });
    });
    if (accounts.length) menu.appendChild(el('div', 'topbar-account-sep')).setAttribute('role', 'separator');
    addItem(function (item) { item.textContent = 'Add a GitHub account…'; }, function () {
      window.Dialogs.showGhLogin({ onSuccess: function () { afterLogin(null); } });
    });
    addItem(function (item) { item.textContent = 'Git accounts (GitHub, GitLab, Bitbucket, Azure)…'; }, function () {
      window.Dialogs.showGhAccounts({ onChange: function () { refresh(true).then(changed); } });
    });
    menu.addEventListener('keydown', onMenuKey);
    wrap.appendChild(menu);
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onOutside, true);
    (items.filter(function (i) { return i.getAttribute('aria-checked') === 'true'; })[0] || items[0]).focus();
  }

  function onMenuKey(e) {
    var i = items.indexOf(document.activeElement);
    var go = function (n) { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
    else if (e.key === 'ArrowDown') go(i < 0 ? 0 : i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? items.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
  }

  // One menu at a time, even if it's clicked again while the list loads.
  var opening = false;
  button.addEventListener('click', function () {
    if (menu) return closeMenu(true);
    if (opening) return;
    opening = true;
    refresh(true).then(function () { opening = false; if (!menu) openMenu(); });
  });
  // gh accounts can change in a terminal: look again when the window comes back.
  window.addEventListener('focus', function () { refresh(false); });
  paint('GitHub', false, 'GitHub account');
  refresh(true);
})();
