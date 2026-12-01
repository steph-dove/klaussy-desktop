const test = require('node:test');
const assert = require('node:assert/strict');

// utils.js reads the preload bridge only inside functions, so a stub `window`
// is enough to load it (same approach as finding-parser.test.js).
global.window = global.window || {};
require('../../renderer/utils');
const AppUtils = global.window.AppUtils;

// Regression: when an agent CLI exits, the main process converts the pty in
// place and sets mode='shell', which relabelled the tab "Shell" and lost the
// task's identity.

test('exitedAgent: recovers the agent that exited', () => {
  assert.equal(AppUtils.exitedAgent({ mode: 'shell', resumeAgent: 'claude' }), 'claude');
  assert.equal(AppUtils.exitedAgent({ mode: 'shell', resumeAgent: 'codex' }), 'codex');
});

test('exitedAgent: a task started as a shell stays a shell', () => {
  assert.equal(AppUtils.exitedAgent({ mode: 'shell' }), null);
  assert.equal(AppUtils.exitedAgent({ mode: 'shell', resumeAgent: null }), null);
  // 'shell' is never a meaningful resume target, so it must not label the tab.
  assert.equal(AppUtils.exitedAgent({ mode: 'shell', resumeAgent: 'shell' }), null);
});

test('exitedAgent: a live agent is not exited', () => {
  assert.equal(AppUtils.exitedAgent({ mode: 'claude' }), null);
  // Resume relaunches the agent but leaves resumeAgent set, so a live mode has
  // to win over it.
  assert.equal(AppUtils.exitedAgent({ mode: 'claude', resumeAgent: 'claude' }), null);
});

test('exitedAgent: tolerates a missing task', () => {
  assert.equal(AppUtils.exitedAgent(null), null);
  assert.equal(AppUtils.exitedAgent(undefined), null);
});

function withPlatform(platform, fn) {
  const prev = global.window.klaus;
  global.window.klaus = { ui: { platform } };
  try { fn(); } finally { global.window.klaus = prev; }
}

function key(opts) {
  return Object.assign({ metaKey: false, ctrlKey: false, shiftKey: false, key: '', code: '' }, opts);
}

test('isAppShortcut: Cmd+key on macOS, not Ctrl', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: 'k' }), 'k'), true);
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, key: 'k' }), 'k'), false);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: 'K', shiftKey: true }), 'k'), true);
  });
});

test('isAppShortcut: Ctrl+Shift+key elsewhere, so plain Ctrl+key stays with the shell', () => {
  withPlatform('linux', () => {
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, key: 'K' }), 'k'), true);
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, key: 'k' }), 'k'), false);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: 'k' }), 'k'), false);
  });
});

test('isAppShortcut: multi-character keys match on physical key code', () => {
  withPlatform('win32', () => {
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, key: '?', code: 'Slash' }), 'Slash'), true);
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, key: '+', code: 'Equal' }), 'Equal'), true);
  });
});

test('isAppShortcut: rejects extra modifiers and wrong codes', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, ctrlKey: true, key: 'k' }), 'k'), false);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, altKey: true, key: 'k' }), 'k'), false);
  });
  withPlatform('linux', () => {
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, metaKey: true, key: 'K' }), 'k'), false);
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, key: '/', code: 'Period' }), 'Slash'), false);
  });
  // AltGr on Windows reports as Ctrl+Alt.
  withPlatform('win32', () => {
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, altKey: true, key: '?', code: 'Slash' }), 'Slash'), false);
  });
});

test('isAppShortcut: macOS matches the printed character, not the physical key', () => {
  withPlatform('darwin', () => {
    // German layout: "-" sits on code Slash.
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: '-', code: 'Slash' }), 'Minus'), true);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: '-', code: 'Slash' }), 'Slash'), false);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: '+', code: 'NumpadAdd' }), 'Equal'), true);
  });
});

test('isAppShortcut: opts.shift pins Shift on macOS only', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, shiftKey: true, key: 'K' }), 'k', { shift: false }), false);
    assert.equal(AppUtils.isAppShortcut(key({ metaKey: true, key: 'k' }), 'k', { shift: true }), false);
  });
  withPlatform('linux', () => {
    assert.equal(AppUtils.isAppShortcut(key({ ctrlKey: true, shiftKey: true, key: 'K' }), 'k', { shift: false }), true);
  });
});

test('isClearShortcut: Cmd+Shift+K on macOS only', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isClearShortcut(key({ metaKey: true, shiftKey: true, key: 'K' })), true);
    assert.equal(AppUtils.isClearShortcut(key({ metaKey: true, key: 'k' })), false);
  });
  withPlatform('linux', () => assert.equal(AppUtils.isClearShortcut(key({ ctrlKey: true, shiftKey: true, key: 'K' })), false));
});

test('isAnyAppShortcut: global shortcuts are kept from the shell, palette with Shift on macOS is not', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isAnyAppShortcut(key({ metaKey: true, key: 'g' })), true);
    assert.equal(AppUtils.isAnyAppShortcut(key({ metaKey: true, shiftKey: true, key: 'K' })), false);
  });
  withPlatform('linux', () => assert.equal(AppUtils.isAnyAppShortcut(key({ ctrlKey: true, key: 'g' })), false));
});

test('isMac: falls back to navigator.platform without the preload bridge', () => {
  const prevKlaus = global.window.klaus;
  const desc = Object.getOwnPropertyDescriptor(global, 'navigator');
  global.window.klaus = undefined;
  try {
    Object.defineProperty(global, 'navigator', { value: { platform: 'MacIntel' }, configurable: true });
    assert.equal(AppUtils.isMac(), true);
    Object.defineProperty(global, 'navigator', { value: { platform: 'Win32' }, configurable: true });
    assert.equal(AppUtils.isMac(), false);
  } finally {
    if (desc) Object.defineProperty(global, 'navigator', desc); else delete global.navigator;
    global.window.klaus = prevKlaus;
  }
});

test('shortcutLabel: platform-specific modifier text', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.shortcutLabel('k'), '⌘K');
    assert.equal(AppUtils.shortcutLabel('Minus'), '⌘\u2212');
    assert.equal(AppUtils.shortcutLabel('Digit0'), '⌘0');
    assert.equal(AppUtils.clearShortcutLabel(), '⌘⇧K');
  });
  withPlatform('linux', () => {
    assert.equal(AppUtils.shortcutLabel('Slash'), 'Ctrl+Shift+/');
    assert.equal(AppUtils.shortcutLabel('Minus'), 'Ctrl+Shift+\u2212');
    assert.equal(AppUtils.shortcutLabel('Digit0'), 'Ctrl+Shift+0');
    assert.equal(AppUtils.clearShortcutLabel(), 'Ctrl+L');
  });
});

test('voice shortcuts: Cmd+Shift on macOS matches the shifted character', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.isNamedShortcut(key({ metaKey: true, shiftKey: true, key: ' ', code: 'Space' }), 'voiceDictate'), true);
    assert.equal(AppUtils.isNamedShortcut(key({ metaKey: true, shiftKey: true, key: ':', code: 'Semicolon' }), 'voiceCommand'), true);
    assert.equal(AppUtils.isNamedShortcut(key({ metaKey: true, key: ' ', code: 'Space' }), 'voiceDictate'), false);
    assert.equal(AppUtils.isNamedShortcut(key({ ctrlKey: true, shiftKey: true, key: ' ', code: 'Space' }), 'voiceDictate'), false);
  });
});

test('voice shortcuts: Ctrl+Shift by physical key elsewhere', () => {
  withPlatform('win32', () => {
    assert.equal(AppUtils.isNamedShortcut(key({ ctrlKey: true, shiftKey: true, key: ' ', code: 'Space' }), 'voiceDictate'), true);
    assert.equal(AppUtils.isNamedShortcut(key({ ctrlKey: true, shiftKey: true, key: ':', code: 'Semicolon' }), 'voiceCommand'), true);
    assert.equal(AppUtils.isNamedShortcut(key({ ctrlKey: true, key: ' ', code: 'Space' }), 'voiceDictate'), false);
  });
});

test('voice shortcuts are kept from the terminal only while voice is on', () => {
  const chord = key({ ctrlKey: true, shiftKey: true, key: ' ', code: 'Space' });
  withPlatform('linux', () => {
    assert.equal(AppUtils.isAnyAppShortcut(chord), false);
    AppUtils.setShortcutActive('voiceDictate', true);
    try {
      assert.equal(AppUtils.isAnyAppShortcut(chord), true);
    } finally {
      AppUtils.setShortcutActive('voiceDictate', false);
    }
    assert.equal(AppUtils.isAnyAppShortcut(chord), false);
  });
});

test('appShortcutLabel shows Shift for shortcuts that require it', () => {
  withPlatform('darwin', () => {
    assert.equal(AppUtils.appShortcutLabel('voiceDictate'), '⌘⇧Space');
    assert.equal(AppUtils.appShortcutLabel('voiceCommand'), '⌘⇧;');
    assert.equal(AppUtils.appShortcutLabel('palette'), '⌘K');
    assert.equal(AppUtils.appShortcutLabel('slash'), '⌘/');
  });
  withPlatform('linux', () => {
    assert.equal(AppUtils.appShortcutLabel('voiceDictate'), 'Ctrl+Shift+Space');
    assert.equal(AppUtils.appShortcutLabel('voiceCommand'), 'Ctrl+Shift+;');
  });
});

test('fuzzyMatch: any word order, substrings, and small typos', () => {
  const title = '#96 fix(a11y): keep focus through re-renders klaussy-desktop steph-dove open';
  assert.equal(AppUtils.fuzzyMatch('keep focus', title), true);
  assert.equal(AppUtils.fuzzyMatch('rerenders focus', title), true);
  assert.equal(AppUtils.fuzzyMatch('renders focus', title), true);
  assert.equal(AppUtils.fuzzyMatch('fokus through', title), true);
  assert.equal(AppUtils.fuzzyMatch('klausy', title), true);
  assert.equal(AppUtils.fuzzyMatch('a11y steph', title), true);
  assert.equal(AppUtils.fuzzyMatch('payments', title), false);
  assert.equal(AppUtils.fuzzyMatch('fox', title), false);
  assert.equal(AppUtils.fuzzyMatch('', title), true);
});

function fakeWebglAddon({ failLoad = false } = {}) {
  const made = [];
  function WebglAddon() {
    this.disposed = false;
    this.lossHandlers = [];
    made.push(this);
  }
  WebglAddon.prototype.onContextLoss = function (fn) { this.lossHandlers.push(fn); };
  WebglAddon.prototype.dispose = function () { this.disposed = true; };
  WebglAddon.prototype.clearTextureAtlas = function () { this.cleared = (this.cleared || 0) + 1; };
  const terminal = {
    element: {},
    addons: [],
    loadAddon(addon) {
      if (failLoad && addon instanceof WebglAddon) throw new Error('WebGL2 not supported');
      this.addons.push(addon);
    },
    dispose() { this.addons.forEach((a) => a.dispose()); },
  };
  return { ns: { WebglAddon }, made, terminal };
}

let observers = [];
function FakeObserver(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
FakeObserver.prototype.observe = function (el) { this.el = el; };
FakeObserver.prototype.disconnect = function () { this.disconnected = true; };
function setVisible(visible) { observers.at(-1).cb([{ isIntersecting: visible }]); }

function withWebgl(opts, fn) {
  const fake = fakeWebglAddon(opts);
  global.window.WebglAddon = fake.ns;
  global.IntersectionObserver = FakeObserver;
  observers = [];
  const warn = console.warn;
  console.warn = () => {};
  try { fn(fake); } finally {
    console.warn = warn;
    delete global.window.WebglAddon;
    delete global.IntersectionObserver;
  }
}

test('attachWebgl: a terminal holds a GPU context only while it is on screen', () => {
  withWebgl({}, ({ made, terminal }) => {
    AppUtils.attachWebgl(terminal);
    assert.equal(made.length, 0, 'nothing until the terminal is visible');
    setVisible(true);
    assert.equal(made.length, 1);
    setVisible(false);
    assert.equal(made[0].disposed, true, 'hidden terminals give their context back');
    setVisible(true);
    assert.equal(made.length, 2, 'showing it again re-attaches');
  });
});

test('attachWebgl: a lost context falls back to DOM and recovers on the next show', () => {
  withWebgl({}, ({ made, terminal }) => {
    AppUtils.attachWebgl(terminal);
    setVisible(true);
    made[0].lossHandlers.forEach((fn) => fn());
    assert.equal(made[0].disposed, true);
    setVisible(false);
    setVisible(true);
    assert.equal(made.length, 2);
  });
});

test('attachWebgl: a machine without WebGL stays on the DOM renderer and stops retrying', () => {
  withWebgl({ failLoad: true }, ({ made, terminal }) => {
    AppUtils.attachWebgl(terminal);
    setVisible(true);
    setVisible(false);
    setVisible(true);
    assert.equal(made.length, 1, 'one failed attempt, no retry loop');
    assert.equal(made[0].disposed, true);
  });
});

test('attachWebgl: disposing the terminal disconnects the observer', () => {
  withWebgl({}, ({ made, terminal }) => {
    AppUtils.attachWebgl(terminal);
    setVisible(true);
    terminal.dispose();
    assert.equal(observers[0].disconnected, true);
    assert.equal(made[0].disposed, true);
  });
});

test('attachWebgl: glyphs drawn before the terminal fonts loaded are redrawn once they have', async () => {
  const fake = fakeWebglAddon();
  global.window.WebglAddon = fake.ns;
  global.IntersectionObserver = FakeObserver;
  observers = [];
  try {
    AppUtils.attachWebgl(fake.terminal);
    setVisible(true);
    await new Promise((r) => setImmediate(r));
    assert.equal(fake.made[0].cleared, 1);
  } finally {
    delete global.window.WebglAddon;
    delete global.IntersectionObserver;
  }
});

test('terminalFont: the icon font is the last fallback, whatever font is chosen, and never twice', () => {
  assert.match(AppUtils.terminalFont(), /^'Geist Mono'.*, 'Symbols Nerd Font Mono'$/);
  assert.equal(AppUtils.terminalFont('Menlo'), "Menlo, 'Symbols Nerd Font Mono'");
  assert.equal(AppUtils.terminalFont("Menlo, 'Symbols Nerd Font Mono'"), "Menlo, 'Symbols Nerd Font Mono'");
});

test('useUnicode11: terminals use Unicode 11 widths, and no addon script is a no-op', () => {
  const loaded = [];
  const terminal = { unicode: { activeVersion: '6' }, loadAddon(a) { loaded.push(a); } };
  function Unicode11Addon() {}
  global.window.Unicode11Addon = { Unicode11Addon };
  try {
    AppUtils.useUnicode11(terminal);
    assert.ok(loaded[0] instanceof Unicode11Addon);
    assert.equal(terminal.unicode.activeVersion, '11');
  } finally {
    delete global.window.Unicode11Addon;
  }
  assert.doesNotThrow(() => AppUtils.useUnicode11({ loadAddon() { throw new Error('should not load'); } }));
});

test('attachWebgl: no addon script means no-op', () => {
  assert.doesNotThrow(() => AppUtils.attachWebgl({ element: {}, loadAddon() { throw new Error('should not load'); } }));
  assert.doesNotThrow(() => AppUtils.attachWebgl(null));
});
