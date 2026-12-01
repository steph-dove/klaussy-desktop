// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
window.AppUtils = (function () {
  function escHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Stricter escape for values interpolated into HTML attributes. Same rules
  // as escHtml for now; kept distinct so callers can signal intent and so we
  // can harden attribute-only rules (e.g. backtick) without touching text.
  function escAttr(s) {
    return escHtml(s);
  }

  function formatAge(isoString) {
    if (!isoString) return '';
    var ms = Date.now() - new Date(isoString).getTime();
    var mins = Math.floor(ms / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    var days = Math.floor(hrs / 24);
    return days + 'd ago';
  }

  var _iconColors = [
    '#2f6eeb', '#d04720', '#38853b', '#ab47bc',
    '#bf5600', '#008476', '#d81b60', '#5c6bc0'
  ];
  function iconColor(name) {
    var hash = 0;
    name = name || '';
    for (var i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    return _iconColors[Math.abs(hash) % _iconColors.length];
  }

  // ---- AI provider labels (single source: preload's static provider list) ----
  // mode is a provider id ('claude' | 'codex' | 'antigravity' | 'copilot' | ...) or
  // 'shell'. Falls back gracefully if the preload bridge isn't ready.
  function _providers() {
    return (window.klaus && window.klaus.ui && window.klaus.ui.providers) || [];
  }
  function modeShortLabel(mode) {
    if (mode === 'shell') return 'sh';
    var p = _providers().find(function (x) { return x.id === mode; });
    return p ? p.shortLabel : 'cc';
  }
  function modeDisplayName(mode) {
    if (mode === 'shell') return 'Shell';
    var p = _providers().find(function (x) { return x.id === mode; });
    return p ? p.displayName : (mode || 'Agent');
  }

  // No default-provider fallback here, unlike the sidebar's Resume target: that
  // would label a deliberately-opened shell with an agent that never ran.
  function exitedAgent(task) {
    if (!task || task.mode !== 'shell') return null;
    var prior = task.resumeAgent;
    return (prior && prior !== 'shell') ? prior : null;
  }

  function isMac() {
    var p = window.klaus && window.klaus.ui && window.klaus.ui.platform;
    return p ? p === 'darwin' : /Mac/.test(navigator.platform);
  }

  // Mac matches e.key so layouts where the key moves still work; elsewhere Shift rewrites e.key, so match the physical code.
  var KEY_CHARS = { Slash: ['/'], Equal: ['=', '+'], Minus: ['-'], Digit0: ['0'], Space: [' '], Semicolon: [';', ':'] };

  // Ctrl+Shift off macOS because plain Ctrl+<letter> belongs to the shell, so opts.shift only matters on macOS.
  function isAppShortcut(e, key, opts) {
    if (e.altKey) return false;
    var mac = isMac();
    var mod = mac ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && e.shiftKey && !e.metaKey);
    if (!mod) return false;
    if (mac && opts && typeof opts.shift === 'boolean' && !!e.shiftKey !== opts.shift) return false;
    if (key.length > 1) return mac ? KEY_CHARS[key].indexOf(e.key) !== -1 : e.code === key;
    return (e.key || '').toLowerCase() === key;
  }

  var CODE_LABELS = { Slash: '/', Equal: '=', Minus: '\u2212', Digit0: '0', Space: 'Space', Semicolon: ';' };
  function shortcutLabel(key, shift) {
    var k = CODE_LABELS[key] || key.toUpperCase();
    return isMac() ? '\u2318' + (shift ? '\u21e7' : '') + k : 'Ctrl+Shift+' + k;
  }

  // Handled in app.js; terminals must not forward these to the shell.
  var APP_SHORTCUTS = {
    palette: { key: 'k', shift: false },
    quickOpen: { key: 'p', shift: false },
    slash: { key: 'Slash' },
    diff: { key: 'g' },
    reopenTab: { key: 't', shift: true },
    voiceDictate: { key: 'Space', shift: true, optIn: true },
    voiceCommand: { key: 'Semicolon', shift: true, optIn: true },
  };

  // Opt-in shortcuts only leave the terminal while their feature is on, so the shell keeps those keys otherwise.
  var optInActive = {};
  function setShortcutActive(name, on) {
    optInActive[name] = !!on;
  }

  function isNamedShortcut(e, name) {
    var s = APP_SHORTCUTS[name];
    return isAppShortcut(e, s.key, s);
  }

  function isAnyAppShortcut(e) {
    return Object.keys(APP_SHORTCUTS).some(function (name) {
      if (APP_SHORTCUTS[name].optIn && !optInActive[name]) return false;
      return isNamedShortcut(e, name);
    });
  }

  function appShortcutLabel(name) {
    return shortcutLabel(APP_SHORTCUTS[name].key, APP_SHORTCUTS[name].shift === true);
  }

  // Elsewhere the shell's own Ctrl+L clears.
  function isClearShortcut(e) {
    return isMac() && isAppShortcut(e, 'k', { shift: true });
  }

  function clearShortcutLabel() {
    return isMac() ? '\u2318\u21e7K' : 'Ctrl+L';
  }

  // Stands in for window.prompt(), which Electron doesn't implement; resolves to the values or null.
  function promptDialog(opts) {
    return new Promise(function (resolve) {
      var overlay = document.createElement('div');
      overlay.className = 'klaus-modal-overlay';
      var html = '<div class="klaus-modal"><h3>' + escHtml(opts.title) + '</h3>';
      opts.fields.forEach(function (f, i) {
        var id = 'prompt-dialog-field-' + i;
        html += '<label class="prompt-dialog-label" for="' + id + '">' + escHtml(f.label) + '</label>'
          + (f.multiline
            ? '<textarea id="' + id + '" class="prompt-dialog-input" rows="4"></textarea>'
            : '<input id="' + id + '" class="prompt-dialog-input" type="text" autocomplete="off" spellcheck="false">');
      });
      html += '<div class="klaus-modal-actions">'
        + '<button type="button" class="klaus-btn klaus-btn-ghost" data-dialog-close>Cancel</button>'
        + '<button type="button" class="klaus-btn klaus-btn-primary prompt-dialog-ok">' + escHtml(opts.okLabel || 'OK') + '</button>'
        + '</div></div>';
      overlay.innerHTML = html;
      var inputs = Array.prototype.slice.call(overlay.querySelectorAll('.prompt-dialog-input'));
      inputs.forEach(function (el, i) { if (opts.fields[i].value) el.value = opts.fields[i].value; });

      function finish(values) {
        overlay.remove();
        resolve(values);
      }
      function submit() {
        var values = inputs.map(function (el) { return el.value.trim(); });
        var missing = opts.fields.findIndex(function (f, i) { return f.required && !values[i]; });
        if (missing >= 0) {
          inputs[missing].setAttribute('aria-invalid', 'true');
          inputs[missing].focus();
          return;
        }
        finish(values);
      }
      overlay.querySelector('[data-dialog-close]').addEventListener('click', function () { finish(null); });
      overlay.querySelector('.prompt-dialog-ok').addEventListener('click', submit);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) finish(null); });
      overlay.addEventListener('keydown', function (e) {
        var multiline = e.target.tagName === 'TEXTAREA';
        if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey) && e.target.classList.contains('prompt-dialog-input')) {
          e.preventDefault();
          submit();
        }
      });
      document.body.appendChild(overlay);
      inputs[0].focus();
    });
  }

  function screenReaderMode(prefs) {
    return !!(prefs && (prefs.screenReaderMode || prefs.screenReaderActive));
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // xterm names every input "Terminal input"; re-read on focus so renamed tasks stay current.
  function labelTerminal(terminal, getLabel) {
    var input = terminal && terminal.textarea;
    if (!input) return;
    var apply = function () { input.setAttribute('aria-label', getLabel()); };
    apply();
    input.addEventListener('focus', apply);
  }

  var DEFAULT_TERMINAL_FONT = "'Geist Mono', 'IBM Plex Mono', 'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace";
  var SYMBOL_FONT = 'Symbols Nerd Font Mono';

  // The symbol font goes last, so it only fills icon glyphs the chosen font lacks.
  function terminalFont(pref) {
    var base = pref || DEFAULT_TERMINAL_FONT;
    return base.indexOf(SYMBOL_FONT) === -1 ? base + ", '" + SYMBOL_FONT + "'" : base;
  }

  // Canvas text never triggers a web font download, so the terminal fonts are asked for up front.
  var terminalFontsReady = typeof document !== 'undefined' && document.fonts && document.fonts.load
    ? Promise.all([
      document.fonts.load("13px 'Geist Mono'", 'a'),
      document.fonts.load("13px '" + SYMBOL_FONT + "'", '\uf113'),
    ]).catch(function (err) { console.warn('[fonts] terminal font failed to load; using the fallback', err); })
    : Promise.resolve();

  // Emoji and CJK take two cells in Unicode 11 widths, which is what Node CLIs (Claude Code's Ink)
  // assume; xterm's default (Unicode 6) gives many emoji one, so text after them overlaps and drifts.
  function useUnicode11(terminal) {
    if (!terminal || !window.Unicode11Addon || !window.Unicode11Addon.Unicode11Addon) return;
    terminal.loadAddon(new window.Unicode11Addon.Unicode11Addon());
    terminal.unicode.activeVersion = '11';
  }

  // Draws on the GPU instead of laying out DOM rows; on any failure xterm keeps its DOM renderer.
  function attachWebgl(terminal) {
    if (!terminal || !window.WebglAddon || !window.WebglAddon.WebglAddon) return;
    var addon = null;
    var unsupported = false;
    function detach() {
      var current = addon;
      addon = null;
      try { if (current) current.dispose(); } catch (_) { /* already gone */ }
    }
    function attach() {
      if (addon || unsupported) return;
      try {
        addon = new window.WebglAddon.WebglAddon();
        addon.onContextLoss(detach);
        terminal.loadAddon(addon);
      } catch (err) {
        unsupported = true;
        console.warn('[webgl] using the DOM renderer:', err && err.message);
        detach();
        return;
      }
      // The glyph atlas keeps whatever was drawn before the fonts arrived.
      terminalFontsReady.then(function () { if (addon) addon.clearTextureAtlas(); });
    }
    // Chromium caps a renderer at ~16 GPU contexts, so only terminals on screen hold one.
    if (typeof IntersectionObserver !== 'function' || !terminal.element) { attach(); return; }
    var observer = new IntersectionObserver(function (entries) {
      if (entries[entries.length - 1].isIntersecting) attach();
      else detach();
    });
    observer.observe(terminal.element);
    terminal.loadAddon({ activate: function () {}, dispose: function () { observer.disconnect(); detach(); } });
  }

  // Flips the button's label briefly and announces the outcome, which the label change alone doesn't.
  var copyTimers = new WeakMap();
  function copyText(btn, text, ms) {
    // Kept on the button so a second click during the flash doesn't capture "Copied" as the label.
    if (btn.dataset.copyLabel == null) btn.dataset.copyLabel = btn.textContent;
    var flash = function (label) {
      clearTimeout(copyTimers.get(btn));
      btn.textContent = label;
      if (window.A11y) window.A11y.announce(label, label === 'Copied' ? 'polite' : 'assertive');
      copyTimers.set(btn, setTimeout(function () { btn.textContent = btn.dataset.copyLabel; }, ms || 1500));
    };
    var write = navigator.clipboard && navigator.clipboard.writeText
      ? navigator.clipboard.writeText(text)
      : window.klaus.fs.copyToClipboard(text);
    return Promise.resolve(write).then(function () { flash('Copied'); }, function () { flash('Copy failed'); });
  }

  function words(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  }

  // Levenshtein distance, giving up once it passes max.
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [];
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      var rowMin = i;
      for (var k = 1; k <= b.length; k++) {
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
        if (cur[k] < rowMin) rowMin = cur[k];
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  // Every query word must appear in any order, as a substring or within one edit (two for long words).
  function fuzzyMatch(query, text) {
    var qWords = words(query);
    if (!qWords.length) return true;
    var haystack = words(text);
    var joined = haystack.join(' ');
    return qWords.every(function (q) {
      if (joined.indexOf(q) !== -1) return true;
      if (q.length < 4) return false;
      var max = q.length >= 8 ? 2 : 1;
      return haystack.some(function (w) { return editDistance(q, w, max) <= max; });
    });
  }

  return {
    copyText: copyText,
    fuzzyMatch: fuzzyMatch,
    screenReaderMode: screenReaderMode,
    labelTerminal: labelTerminal,
    attachWebgl: attachWebgl,
    terminalFont: terminalFont,
    useUnicode11: useUnicode11,
    prefersReducedMotion: prefersReducedMotion,
    promptDialog: promptDialog,
    isMac: isMac,
    isAppShortcut: isAppShortcut,
    shortcutLabel: shortcutLabel,
    isNamedShortcut: isNamedShortcut,
    isAnyAppShortcut: isAnyAppShortcut,
    appShortcutLabel: appShortcutLabel,
    setShortcutActive: setShortcutActive,
    isClearShortcut: isClearShortcut,
    clearShortcutLabel: clearShortcutLabel,
    escHtml: escHtml,
    escAttr: escAttr,
    formatAge: formatAge,
    iconColor: iconColor,
    modeShortLabel: modeShortLabel,
    modeDisplayName: modeDisplayName,
    exitedAgent: exitedAgent,
  };
})();
