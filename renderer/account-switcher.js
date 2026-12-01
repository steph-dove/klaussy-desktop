// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The sidebar gear's menu: forge accounts and settings, the only way to them in a browser tab (no app menu).
(function () {
  'use strict';
  var button = document.getElementById('btn-prefs');
  var klaus = window.klaus;
  if (!button || !klaus || !klaus.ui) return;

  var REREAD_MS = 30000; // at most this often on window focus
  var FROM = 'settings-menu';

  // An older helper may lack a forge's API; that forge is left out.
  var FORGES = [
    { id: 'github', label: 'GitHub', api: klaus.gh,
      name: function (a) { return a.username; },
      broken: function (a) { return !a.valid; },
      switchTo: function (a) { return klaus.gh.switchAccount(a.username); } },
    { id: 'gitlab', label: 'GitLab', api: klaus.glab,
      name: function (a) { return a.username + (a.hostname && a.hostname !== 'gitlab.com' ? ' (' + a.hostname + ')' : ''); },
      broken: function (a) { return a.valid === false; },
      switchTo: function (a) { return klaus.glab.switchAccount(a.username, a.hostname || 'gitlab.com'); } },
    { id: 'bitbucket', label: 'Bitbucket', api: klaus.bitbucket,
      name: function (a) { return a.username + (a.hostname && a.hostname !== 'bitbucket.org' ? ' (' + a.hostname + ')' : ''); },
      broken: function () { return false; },
      switchTo: function (a) { return klaus.bitbucket.switchAccount(a.username, a.hostname || 'bitbucket.org'); } },
    { id: 'azure', label: 'Azure DevOps', api: klaus.azure,
      name: function (a) { return a.user || a.id; },
      broken: function (a) { return !!a.needsReentry; },
      switchTo: function (a) {
        return klaus.azure.switchAccount(a.id).then(function (r) {
          return r && r.ok === false ? { error: r.error || 'account not found' } : r;
        });
      } },
  ].filter(function (f) { return f.api && typeof f.api.listAccounts === 'function'; });

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function announce(text) { if (window.A11y && window.A11y.announce) window.A11y.announce(text); }
  function toastError(text) { if (window.toast && window.toast.error) window.toast.error(text); }

  var accounts = {};
  var unreadable = {}; // forge id -> true when its last read threw
  // GH_TOKEN/GITHUB_TOKEN overrides gh's accounts; an older helper doesn't report it, so a refused switch sets it too.
  var envToken = null;
  var envFromRefusal = false;

  // A current installed helper drops the token itself, so one known only from a refusal is an older install.
  function envFix() {
    if (envFromRefusal) {
      return { text: 'Restart Maussian without it:', cmd: 'maussian stop && env -u GH_TOKEN -u GITHUB_TOKEN maussian start' };
    }
    if (window.__maussianProcess) {
      return { text: 'Stop npm run web and start it again without it:', cmd: 'env -u GH_TOKEN -u GITHUB_TOKEN npm run web -- --hosted' };
    }
    return { text: 'Quit Maussian and open it from the Dock or Finder, not from a terminal where it’s set.', cmd: null };
  }

  function activeOf(forgeId) {
    return (accounts[forgeId] || []).filter(function (a) { return a.active; })[0] || null;
  }

  function paint() {
    var problems = [];
    if (envToken) problems.push('GitHub is using $' + envToken);
    FORGES.forEach(function (f) {
      var a = activeOf(f.id);
      if (unreadable[f.id]) problems.push('Couldn’t read ' + f.label + ' accounts');
      else if (a && f.broken(a)) problems.push(f.label + ' account ' + f.name(a) + ' is signed out');
    });
    var gh = activeOf('github');
    var label = 'Settings and accounts' + (gh && gh.valid ?', GitHub: ' + gh.username : '');
    if (problems.length) label += '. ' + problems.join('. ');
    button.classList.toggle('is-warning', problems.length > 0);
    button.setAttribute('aria-label', label);
    button.title = problems.length ? problems.join('\n') : 'Settings and accounts';
  }

  // A forced read during one in flight reads again after it, so the result is never older than the call.
  var lastRead = 0;
  var reading = null;
  function refresh(force) {
    if (reading) return force ? reading.then(function () { return refresh(true); }) : reading;
    if (!force && Date.now() - lastRead < REREAD_MS) return Promise.resolve();
    lastRead = Date.now();
    reading = Promise.all(FORGES.map(function (f) {
      return Promise.resolve().then(function () { return f.api.listAccounts(); }).then(function (r) {
        accounts[f.id] = (r && r.accounts) || [];
        // An error with the result is the CLI saying it isn't set up (no glab, not signed in):
        // that's no accounts, not a failure. Only a read that throws is.
        unreadable[f.id] = false;
        if (f.id === 'github' && r && 'envToken' in r) { envToken = r.envToken || null; envFromRefusal = false; }
      }, function () {
        accounts[f.id] = accounts[f.id] || [];
        unreadable[f.id] = true;
      });
    })).then(function () { paint(); reading = null; });
    return reading;
  }

  function changed(forge) {
    var active = activeOf(forge.id);
    window.dispatchEvent(new CustomEvent('maussian:forge-account-changed', {
      detail: { forge: forge.id, username: active ? forge.name(active) : null, from: FROM },
    }));
  }

  function openGitAccounts() {
    if (window.Dialogs && window.Dialogs.showGhAccounts) window.Dialogs.showGhAccounts();
  }

  // Only make the account active if that's who actually signed in.
  function afterGhLogin(wanted) {
    var gh = FORGES.filter(function (f) { return f.id === 'github'; })[0];
    return refresh(true).then(async function () {
      var target = wanted && (accounts.github || []).filter(function (a) { return a.username === wanted && a.valid; })[0];
      // switchTo announces and fires the change itself.
      if (target && !target.active) return switchTo(gh, target);
      var active = activeOf('github');
      if (active) announce('Using GitHub as ' + active.username);
      changed(gh);
    });
  }
  function ghLogin(wanted) {
    if (!window.Dialogs || !window.Dialogs.showGhLogin) return openGitAccounts();
    window.Dialogs.showGhLogin({ onSuccess: function () { afterGhLogin(wanted); } });
  }

  async function switchTo(forge, a) {
    if (forge.broken(a)) {
      if (forge.id === 'github') return ghLogin(a.username);
      return openGitAccounts();
    }
    if (a.active) return;
    var r;
    try {
      r = await forge.switchTo(a);
    } catch (e) {
      r = { error: (e && e.message) || String(e) };
    }
    if (r && r.needsLogin && forge.id === 'github') return ghLogin(a.username);
    if (r && r.error) {
      var m = forge.id === 'github' && /\b(GH_TOKEN|GITHUB_TOKEN) environment variable/.exec(r.error);
      if (m) {
        envToken = m[1];
        envFromRefusal = true;
        paint();
        var fix = envFix();
        toastError('Can’t switch accounts while $' + envToken + ' is set. ' + fix.text + (fix.cmd ? ' ' + fix.cmd : ''));
      } else {
        toastError('Couldn’t switch to ' + forge.name(a) + ' on ' + forge.label + ': ' + r.error);
      }
      return refresh(true);
    }
    await refresh(true);
    announce(forge.label + ' account switched to ' + forge.name(a));
    changed(forge);
  }

  var menu = null;
  var items = [];
  var opening = false;

  function closeMenu(focusButton) {
    opening = false;
    if (!menu) return;
    menu.remove();
    menu = null;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onOutside, true);
    if (focusButton) button.focus();
  }
  function onOutside(e) {
    if (menu && !menu.contains(e.target) && !button.contains(e.target)) closeMenu(false);
  }

  // Fixed and on <body>, since the sidebar's backdrop-filter clips fixed children.
  function place() {
    if (!button.getBoundingClientRect) return;
    var r = button.getBoundingClientRect();
    var sidebar = document.getElementById('sidebar');
    var rail = sidebar && sidebar.classList.contains('collapsed');
    var vh = window.innerHeight || 0;
    menu.style.left = Math.max(8, rail ? r.right + 8 : r.left) + 'px';
    menu.style.bottom = Math.max(8, vh - (rail ? r.bottom : r.top - 6)) + 'px';
  }

  function add(fill, onPick, opts) {
    opts = opts || {};
    var item = el('button', 'settings-menu-item');
    item.type = 'button';
    item.setAttribute('role', 'checked' in opts ? 'menuitemradio' : 'menuitem');
    if ('checked' in opts) item.setAttribute('aria-checked', String(!!opts.checked));
    if (opts.disabled) item.setAttribute('aria-disabled', 'true');
    if (typeof fill === 'string') item.textContent = fill; else fill(item);
    item.addEventListener('click', function () {
      if (opts.disabled) return;
      closeMenu(true);
      try {
        var p = onPick();
        if (p && typeof p.catch === 'function') p.catch(function (e) { toastError(String(e && e.message || e)); });
      } catch (e) {
        toastError(String(e && e.message || e));
      }
    });
    menu.appendChild(item);
    items.push(item);
  }
  function note(cls, text, tag) {
    var n = menu.appendChild(el(tag || 'div', cls, text));
    if (cls === 'settings-menu-sep') n.setAttribute('role', 'separator');
    return n;
  }

  function buildAccounts() {
    if (envToken) {
      var fix = envFix();
      note('settings-menu-env', 'Maussian is using $' + envToken + ' from where it was started, so it can’t switch GitHub accounts. ' + fix.text);
      if (fix.cmd) note('settings-menu-env-cmd', fix.cmd, 'code');
    }
    FORGES.forEach(function (f) {
      var list = accounts[f.id] || [];
      if (!list.length && f.id !== 'github' && !unreadable[f.id]) return;
      note('settings-menu-head', f.label);
      if (unreadable[f.id]) note('settings-menu-env', 'Couldn’t read these accounts. Git accounts below shows why.');
      list.forEach(function (a) {
        add(function (item) {
          item.appendChild(el('span', 'settings-menu-check', a.active ? '✓' : '')).setAttribute('aria-hidden', 'true');
          item.appendChild(el('span', 'settings-menu-name', f.name(a)));
          if (f.broken(a)) item.appendChild(el('span', 'settings-menu-note', 'signed out, sign in'));
        }, function () { return switchTo(f, a); }, { checked: a.active, disabled: f.id === 'github' && !!envToken });
      });
      if (f.id === 'github' && !list.length) add('Sign in to GitHub…', function () { ghLogin(null); });
    });
    add('Git accounts (add, remove, other forges)…', openGitAccounts);
  }

  function buildSettings() {
    var D = window.Dialogs || {};
    var A = window.App || {};
    add('Preferences…', function () { klaus.ui.openPreferences(); });
    if (A.showThemePicker) add('Theme…', function () { A.showThemePicker(); });
    if (D.checkAndPromptDeps) add('Setup check…', function () { D.checkAndPromptDeps({ force: true }); });
    if (D.showMcpServers) add('MCP servers…', function () { D.showMcpServers(); });
    note('settings-menu-sep');
    if (D.showShortcuts) add('Keyboard shortcuts', function () { D.showShortcuts(); });
    if (D.showHowToUse) add('How to use Maussian', function () { D.showHowToUse(); });
    if (A.showLogViewer) add('Logs', function () { A.showLogViewer(); });
    if (A.showAboutDialog) add('About Maussian', function () { A.showAboutDialog(); });
  }

  function openMenu() {
    menu = el('div', 'settings-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Settings and accounts');
    items = [];
    if (FORGES.length) {
      buildAccounts();
      note('settings-menu-sep');
    }
    buildSettings();
    menu.addEventListener('keydown', function (e) {
      var i = items.indexOf(document.activeElement);
      var go = function (n) { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
      else if (e.key === 'ArrowDown') go(i < 0 ? 0 : i + 1);
      else if (e.key === 'ArrowUp') go(i < 0 ? items.length - 1 : i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(items.length - 1);
    });
    document.body.appendChild(menu);
    place();
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onOutside, true);
    var first = items.filter(function (it) { return it.getAttribute('aria-checked') === 'true'; })[0] || items[0];
    if (first) first.focus();
  }

  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', function () {
    if (menu) return closeMenu(true);
    if (opening) return;
    opening = true;
    refresh(true).catch(function (e) { console.warn('[settings-menu] reading accounts failed', e); }).then(function () {
      if (!opening) return;
      opening = false;
      openMenu();
    });
  });

  window.addEventListener('focus', function () { refresh(false); });
  window.addEventListener('maussian:forge-account-changed', function (e) {
    if (!e || !e.detail || e.detail.from !== FROM) refresh(true);
  });
  paint();
  refresh(true);
})();
