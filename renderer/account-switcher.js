// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The right end of the window's top bar (#window-color-bar):
//  - a settings menu (Preferences, theme, accounts, setup...), which in a
//    browser is the only way to them, since a tab has no app menu;
//  - the GitHub account pill: which gh account Maussian is using, and a menu
//    to switch, sign one back in, add one, or open Git accounts. A switch
//    fires 'maussian:gh-account-changed' so views showing an access error
//    can retry.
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
  var GEAR_PATH = 'M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM6.9 1h2.2l.35 1.75 1.2.5 1.5-1 1.55 1.55-1 1.5.5 1.2L15 6.9v2.2l-1.75.35'
    + '-.5 1.2 1 1.5-1.55 1.55-1.5-1-1.2.5L9.1 15H6.9l-.35-1.75-1.2-.5-1.5 1-1.55-1.55 1-1.5-.5-1.2L1 9.1V6.9l1.75-.35.5-1.2-1-1.5'
    + ' 1.55-1.55 1.5 1 1.2-.5z';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function icon(d) {
    var svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
    return svg;
  }
  function announce(text) { if (window.A11y && window.A11y.announce) window.A11y.announce(text); }
  function toastError(text) { if (window.toast && window.toast.error) window.toast.error(text); }

  var wrap = el('div', 'topbar-account');
  bar.appendChild(wrap);

  // ---- a button with a menu: one open at a time, keyboard as a menu --------

  var open = null; // { menu, button }
  function closeMenu(focusButton) {
    if (!open) return;
    var was = open;
    open = null;
    was.menu.remove();
    was.button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onOutside, true);
    if (focusButton) was.button.focus();
  }
  function onOutside(e) { if (open && !wrap.contains(e.target)) closeMenu(false); }

  // build(add, note) fills the menu: add(fill, onPick, { checked, disabled }), note(text).
  function menuButton(button, label, build) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    var items = [];
    var openIt = function () {
      var menu = el('div', 'topbar-account-menu');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', label);
      items = [];
      build(function add(fill, onPick, opts) {
        opts = opts || {};
        var item = el('button', 'topbar-account-item');
        item.type = 'button';
        item.setAttribute('role', 'checked' in opts ? 'menuitemradio' : 'menuitem');
        if ('checked' in opts) item.setAttribute('aria-checked', String(!!opts.checked));
        if (opts.disabled) item.setAttribute('aria-disabled', 'true');
        if (typeof fill === 'string') item.textContent = fill; else fill(item);
        item.addEventListener('click', function () {
          if (opts.disabled) return;
          closeMenu(true);
          onPick();
        });
        menu.appendChild(item);
        items.push(item);
      }, function note(cls, text, tag) {
        var n = menu.appendChild(el(tag || 'div', cls, text));
        if (cls === 'topbar-account-sep') n.setAttribute('role', 'separator');
      });
      menu.addEventListener('keydown', function (e) {
        var i = items.indexOf(document.activeElement);
        var go = function (n) { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
        else if (e.key === 'ArrowDown') go(i < 0 ? 0 : i + 1);
        else if (e.key === 'ArrowUp') go(i < 0 ? items.length - 1 : i - 1);
        else if (e.key === 'Home') go(0);
        else if (e.key === 'End') go(items.length - 1);
      });
      wrap.appendChild(menu);
      open = { menu: menu, button: button };
      button.setAttribute('aria-expanded', 'true');
      document.addEventListener('mousedown', onOutside, true);
      var first = items.filter(function (it) { return it.getAttribute('aria-checked') === 'true'; })[0] || items[0];
      if (first) first.focus();
    };
    return openIt;
  }

  // ---- settings ----------------------------------------------------------------

  var settings = el('button', 'topbar-account-btn topbar-settings-btn');
  settings.type = 'button';
  settings.setAttribute('aria-label', 'Settings and help');
  settings.title = 'Settings and help';
  settings.appendChild(icon(GEAR_PATH));
  wrap.appendChild(settings);
  var call = function (fn) { return function () { try { fn(); } catch (e) { toastError(String(e && e.message || e)); } }; };
  var openSettings = menuButton(settings, 'Settings and help', function (add, note) {
    var D = window.Dialogs || {};
    var A = window.App || {};
    add('Preferences…', call(function () { window.klaus.ui.openPreferences(); }));
    if (A.showThemePicker) add('Theme…', call(function () { A.showThemePicker(); }));
    if (D.showGhAccounts) add('Git accounts…', call(function () { D.showGhAccounts(); }));
    if (D.checkAndPromptDeps) add('Setup check…', call(function () { D.checkAndPromptDeps({ force: true }); }));
    if (D.showMcpServers) add('MCP servers…', call(function () { D.showMcpServers(); }));
    note('topbar-account-sep');
    if (D.showShortcuts) add('Keyboard shortcuts', call(function () { D.showShortcuts(); }));
    if (D.showHowToUse) add('How to use Maussian', call(function () { D.showHowToUse(); }));
    if (A.showLogViewer) add('Logs', call(function () { A.showLogViewer(); }));
    if (A.showAboutDialog) add('About Maussian', call(function () { A.showAboutDialog(); }));
  });
  settings.addEventListener('click', function () {
    if (open && open.button === settings) return closeMenu(true);
    opening = false; // an account menu still loading doesn't open over this one
    closeMenu(false);
    openSettings();
  });

  // ---- the GitHub account pill -------------------------------------------------

  var button = el('button', 'topbar-account-btn');
  button.type = 'button';
  wrap.appendChild(button);

  var accounts = [];
  // GH_TOKEN or GITHUB_TOKEN when one set where Maussian started overrides
  // gh's accounts (and makes switching refuse). The helper says so; an older
  // one doesn't, so a switch refused for it sets this too (envFromRefusal).
  // A helper restart reloads the page, so none of this outlives it.
  var envToken = null;
  var envFromRefusal = false;

  // How to get rid of it depends on what's running. An installed helper drops
  // the token itself now, so one that still has it is an older install (we
  // only learn of it from a refusal); otherwise it's a checkout's npm run web
  // in a browser, or the desktop app started from a terminal.
  function envFix() {
    if (envFromRefusal) {
      return { text: 'Restart Maussian without it:', cmd: 'maussian stop && env -u GH_TOKEN -u GITHUB_TOKEN maussian start' };
    }
    if (window.__maussianProcess) {
      return { text: 'Stop npm run web and start it again without it:', cmd: 'env -u GH_TOKEN -u GITHUB_TOKEN npm run web -- --hosted' };
    }
    return { text: 'Quit Maussian and open it from the Dock or Finder, not from a terminal where it’s set.', cmd: null };
  }

  function paint(label, warning, aria) {
    button.textContent = '';
    button.appendChild(icon(GH_PATH));
    if (warning) button.appendChild(el('span', 'topbar-account-warn', '⚠'));
    button.appendChild(el('span', 'topbar-account-name', label));
    button.appendChild(el('span', null, '▾')).setAttribute('aria-hidden', 'true');
    button.classList.toggle('is-warning', !!warning);
    button.setAttribute('aria-label', aria || label);
  }
  function activeAccount() { return accounts.filter(function (a) { return a.active; })[0] || null; }
  function paintAccounts(error) {
    var active = activeAccount();
    if (envToken) {
      paint('$' + envToken, true, 'GitHub: using the ' + envToken + ' environment variable, so accounts can’t be switched');
    } else if (active) {
      paint('@' + active.username + (active.valid ? '' : ' · signed out'), !active.valid,
        'GitHub account: ' + active.username + (active.valid ? '' : ', signed out') + '. Switch account');
    } else {
      paint(error ? 'GitHub: not set up' : 'Sign in to GitHub', true);
    }
  }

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
      if (r && 'envToken' in r) { envToken = r.envToken || null; envFromRefusal = false; }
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

  // After signing in: make that account active if it's the one signed in,
  // and say who's in use either way.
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
      var m = /\b(GH_TOKEN|GITHUB_TOKEN) environment variable/.exec(r.error);
      if (m) {
        envToken = m[1];
        envFromRefusal = true;
        paintAccounts();
        var fix = envFix();
        toastError('Can’t switch accounts while $' + envToken + ' is set. ' + fix.text + (fix.cmd ? ' ' + fix.cmd : ''));
      } else {
        toastError('Couldn’t switch to ' + a.username + ': ' + r.error);
      }
      return refresh(true);
    }
    await refresh(true);
    announce('GitHub account switched to ' + a.username);
    changed();
  }

  var openAccounts = menuButton(button, 'GitHub accounts', function (add, note) {
    if (envToken) {
      var fix = envFix();
      note('topbar-account-env', 'Maussian is using $' + envToken + ' from where it was started, so it can’t switch accounts. ' + fix.text);
      if (fix.cmd) note('topbar-account-env-cmd', fix.cmd, 'code');
    }
    if (accounts.length) note('topbar-account-head', 'Use GitHub as');
    accounts.forEach(function (a) {
      add(function (item) {
        item.appendChild(el('span', 'topbar-account-check', a.active ? '✓' : '')).setAttribute('aria-hidden', 'true');
        item.appendChild(el('span', null, a.username));
        if (!a.valid) item.appendChild(el('span', 'topbar-account-note', 'signed out, sign in'));
      }, function () { switchTo(a); }, { checked: a.active, disabled: !!envToken });
    });
    if (accounts.length) note('topbar-account-sep');
    add('Add a GitHub account…', function () {
      window.Dialogs.showGhLogin({ onSuccess: function () { afterLogin(null); } });
    });
    add('Git accounts (GitHub, GitLab, Bitbucket, Azure)…', function () {
      window.Dialogs.showGhAccounts({ onChange: function () { refresh(true).then(changed); } });
    });
  });

  // One menu at a time, even if it's clicked again while the list loads.
  var opening = false;
  button.addEventListener('click', function () {
    if (open && open.button === button) return closeMenu(true);
    if (opening) return;
    closeMenu(false);
    opening = true;
    refresh(true).then(function () {
      if (!opening) return; // the settings menu opened meanwhile
      opening = false;
      if (!open) openAccounts();
    });
  });
  // gh accounts can change in a terminal: look again when the window comes back.
  window.addEventListener('focus', function () { refresh(false); });
  paint('GitHub', false, 'GitHub account');
  refresh(true);
})();
