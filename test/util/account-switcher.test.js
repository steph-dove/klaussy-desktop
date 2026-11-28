require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const SWITCHER = fs.readFileSync(path.join(RENDERER, 'account-switcher.js'), 'utf8');
const COLOR = fs.readFileSync(path.join(RENDERER, 'window-color.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

// Just enough DOM for these two scripts.
function makeDom() {
  let focused = null;
  const listeners = { window: {}, document: {} };
  function element(tag) {
    const e = {
      tag, children: [], attrs: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; }, removeProperty(k) { delete this.props[k]; } },
      parent: null, handlers: {}, type: '',
      classes: new Set(),
      get className() { return [...this.classes].join(' '); },
      set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); },
      get classList() {
        const c = this.classes;
        return { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on) => (on ? c.add(x) : c.delete(x)) };
      },
      _text: '',
      get textContent() { return this._text + this.children.map((k) => k.textContent).join(''); },
      set textContent(v) { this.children = []; this._text = String(v); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      appendChild(k) { k.parent = this; this.children.push(k); return k; },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((k) => k !== this); this.parent = null; },
      contains(k) { for (let n = k; n; n = n.parent) if (n === this) return true; return false; },
      addEventListener(t, fn) { this.handlers[t] = fn; },
      focus() { focused = this; },
      click() { this.handlers.click && this.handlers.click({}); },
    };
    return e;
  }
  const html = element('html');
  const body = element('body');
  const bar = element('div');
  bar.attrs.id = 'window-color-bar';
  body.appendChild(bar);
  const document = {
    body, documentElement: html,
    getElementById: (id) => (id === 'window-color-bar' ? bar : null),
    createElement: element,
    createElementNS: (_ns, tag) => element(tag),
    addEventListener: (t, fn) => { listeners.document[t] = fn; },
    removeEventListener: (t) => { delete listeners.document[t]; },
    get activeElement() { return focused; },
  };
  return { document, body, bar, html, listeners };
}

function run(src, dom, klaus, extra = {}) {
  const events = [];
  const sandbox = {
    document: dom.document, klaus,
    addEventListener: (t, fn) => { dom.listeners.window[t] = fn; },
    dispatchEvent: (e) => events.push(e),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Date, Promise, console, ...extra,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  return { sandbox, events };
}

// ---- window-color.js: text that reads on the window color -------------------

function textFor(color) {
  const dom = makeDom();
  let apply;
  run(COLOR, dom, { ui: { platform: 'darwin', getWindowColor: () => ({ then: (fn) => { apply = fn; return { catch() {} }; } }), onWindowColorChanged() {} } });
  apply(color);
  return dom.html.style.props['--window-color-text'];
}

test('text on the window color is dark on light colors and light on dark ones', () => {
  assert.strictEqual(textFor('#6a28d9'), '#ffffff', 'purple');
  assert.strictEqual(textFor('#ffd400'), '#0b0f19', 'yellow');
  assert.strictEqual(textFor('#fff'), '#0b0f19', '3-digit white');
  assert.strictEqual(textFor('#000'), '#ffffff', '3-digit black');
  // The flip point (luminance 0.18) falls between these two greys.
  assert.strictEqual(textFor('#757575'), '#ffffff', 'luminance 0.178');
  assert.strictEqual(textFor('#767676'), '#0b0f19', 'luminance 0.181');
  assert.strictEqual(textFor('rgb(1,2,3)'), '#ffffff', 'not hex: light');
});

test('the browser gets the top bar on any OS; the desktop app only on macOS', () => {
  const win = makeDom();
  run(COLOR, win, { ui: { platform: 'win32', getWindowColor: () => Promise.resolve(null), onWindowColorChanged() {} } }, { __maussianProcess: {} });
  assert.ok(win.body.classList.contains('custom-titlebar'));
  const desktop = makeDom();
  run(COLOR, desktop, { ui: { platform: 'win32', getWindowColor: () => Promise.resolve(null), onWindowColorChanged() {} } });
  assert.ok(!desktop.body.classList.contains('custom-titlebar'));
});

// ---- account-switcher.js ------------------------------------------------------

function switcher({ accounts, titlebar = true, switchResult, onSwitch, envToken, browser = false, slowList = false } = {}) {
  const dom = makeDom();
  if (titlebar) dom.body.classList.add('custom-titlebar');
  const state = { accounts: accounts.map((a) => ({ ...a })), reads: 0, switched: [], logins: [] };
  const klaus = {
    gh: {
      listAccounts: async () => {
        state.reads++;
        if (slowList) await new Promise((r) => setTimeout(r, 30));
        const r = { accounts: state.accounts.map((a) => ({ ...a })) };
        if (envToken !== undefined) r.envToken = envToken;
        return r;
      },
      switchAccount: async (u) => {
        state.switched.push(u);
        if (onSwitch) return onSwitch(u, state);
        state.accounts.forEach((a) => { a.active = a.username === u; });
        return switchResult || { ok: true };
      },
    },
  };
  const toasts = [];
  const calls = [];
  klaus.ui = { openPreferences: () => calls.push('preferences') };
  const { events } = run(SWITCHER, dom, klaus, {
    Dialogs: {
      showGhLogin: (o) => state.logins.push(o), showGhAccounts: () => calls.push('accounts'),
      checkAndPromptDeps: () => calls.push('setup'), showShortcuts: () => calls.push('shortcuts'),
      showMcpServers: () => calls.push('mcp'), showHowToUse: () => calls.push('howto'),
    },
    App: {
      showThemePicker: () => calls.push('theme'), showAboutDialog: () => calls.push('about'),
      showLogViewer: () => { throw new Error('log viewer broke'); },
    },
    toast: { error: (m) => toasts.push(m) },
    A11y: { announce() {} },
    ...(browser ? { __maussianProcess: {} } : {}),
  });
  const wrap = dom.bar.children[0];
  const settings = wrap && wrap.children[0];
  const button = wrap && wrap.children[1];
  const menu = () => wrap.children.find((c) => c.classes.has('topbar-account-menu'));
  const menuItems = () => (menu() ? menu().children.filter((c) => c.tag === 'button') : []);
  return { dom, state, events, toasts, wrap, button, settings, menu, menuItems, calls };
}

const TWO = [{ username: 'steph-dove', active: true, valid: true }, { username: 'stephanie913', active: false, valid: true }];

test('the pill shows the active account, and a ⚠ when its token expired', async () => {
  let s = switcher({ accounts: TWO });
  await flush();
  assert.match(s.button.textContent, /@steph-dove/);
  assert.ok(!s.button.classes.has('is-warning'));
  s = switcher({ accounts: [{ username: 'old', active: true, valid: false }] });
  await flush();
  assert.match(s.button.textContent, /⚠.*@old · signed out/);
  assert.match(s.button.getAttribute('aria-label'), /signed out/);
});

test('nothing at all where the top bar isn’t shown: no pill, no gh calls', async () => {
  const s = switcher({ accounts: TWO, titlebar: false });
  await flush();
  assert.strictEqual(s.dom.bar.children.length, 0);
  assert.strictEqual(s.state.reads, 0);
});

test('switching changes the pill from a fresh read and says so with an event', async () => {
  const s = switcher({ accounts: TWO });
  await flush();
  s.button.click();
  await flush();
  const other = s.menuItems().find((i) => /stephanie913/.test(i.textContent));
  other.click();
  await flush();
  assert.deepStrictEqual(s.state.switched, ['stephanie913']);
  assert.match(s.button.textContent, /@stephanie913/);
  assert.strictEqual(s.events.at(-1).type, 'maussian:gh-account-changed');
  assert.strictEqual(s.events.at(-1).detail.username, 'stephanie913');
});

test('a switch that throws says so instead of failing silently', async () => {
  const s = switcher({ accounts: TWO, onSwitch: () => { throw new Error('ipc gone'); } });
  await flush();
  s.button.click();
  await flush();
  s.menuItems().find((i) => /stephanie913/.test(i.textContent)).click();
  await flush();
  assert.match(s.toasts[0], /Couldn’t switch to stephanie913: ipc gone/);
  assert.strictEqual(s.events.length, 0);
});

test('an account whose token expired is signed in, then made active only if that’s who signed in', async () => {
  const s = switcher({ accounts: [{ username: 'a', active: true, valid: true }, { username: 'b', active: false, valid: false }] });
  await flush();
  s.button.click();
  await flush();
  s.menuItems().find((i) => i.children.some((c) => c.textContent === 'b')).click();
  await flush();
  assert.strictEqual(s.state.switched.length, 0, 'no switch into a broken account');
  assert.strictEqual(s.state.logins.length, 1);
  // They signed in as b: it's valid now, and gh made it active.
  s.state.accounts = [{ username: 'a', active: false, valid: true }, { username: 'b', active: true, valid: true }];
  s.state.logins[0].onSuccess();
  await flush();
  assert.strictEqual(s.events.at(-1).detail.username, 'b');
});

test('one menu even when clicked twice while the list loads; keys move and close it', async () => {
  const s = switcher({ accounts: TWO });
  await flush();
  s.button.click();
  s.button.click();
  await flush();
  assert.strictEqual(s.wrap.children.filter((c) => c.classes.has('topbar-account-menu')).length, 1);
  const keys = s.menu().handlers.keydown;
  const press = (key) => keys({ key, preventDefault() {} });
  const items = s.menuItems();
  assert.strictEqual(s.dom.document.activeElement, items[0], 'starts on the active account');
  press('End');
  assert.strictEqual(s.dom.document.activeElement, items.at(-1));
  press('ArrowDown');
  assert.strictEqual(s.dom.document.activeElement, items[0], 'wraps');
  press('Home');
  press('ArrowUp');
  assert.strictEqual(s.dom.document.activeElement, items.at(-1));
  press('Tab');
  assert.strictEqual(s.menu(), undefined);
  assert.strictEqual(s.dom.document.activeElement, s.button, 'focus back on the pill');
});

test('a forced read while one is in flight reads again afterwards', async () => {
  const s = switcher({ accounts: TWO });
  await flush();
  const before = s.state.reads;
  s.dom.listeners.window.focus(); // throttled: within 30 s of the last read
  await flush();
  assert.strictEqual(s.state.reads, before);
  s.button.click();
  await flush();
  assert.strictEqual(s.state.reads, before + 1);
});

test('the settings menu reaches everything a browser tab has no app menu for', async () => {
  const s = switcher({ accounts: TWO });
  await flush();
  s.settings.click();
  const labels = s.menuItems().map((i) => i.textContent);
  assert.deepStrictEqual(labels, ['Preferences…', 'Theme…', 'Git accounts…', 'Setup check…', 'MCP servers…',
    'Keyboard shortcuts', 'How to use Maussian', 'Logs', 'About Maussian']);
  assert.ok(s.menu().children.some((c) => c.attrs.role === 'separator'));
  s.settings.click(); // closes it
  for (const label of labels) {
    s.settings.click();
    s.menuItems().find((i) => i.textContent === label).click();
  }
  assert.deepStrictEqual(s.calls, ['preferences', 'theme', 'accounts', 'setup', 'mcp', 'shortcuts', 'howto', 'about']);
  assert.match(s.toasts[0], /log viewer broke/, 'a failing item says so');
});

test('the settings button toggles its menu, and replaces the account menu, never stacks on it', async () => {
  const s = switcher({ accounts: TWO, slowList: true });
  await flush();
  s.settings.click();
  assert.ok(s.menu());
  s.settings.click();
  assert.strictEqual(s.menu(), undefined, 'second click closes');
  // The account menu is still loading when settings is clicked.
  s.button.click();
  s.settings.click();
  await new Promise((r) => setTimeout(r, 80));
  await flush();
  const menus = s.wrap.children.filter((c) => c.classes.has('topbar-account-menu'));
  assert.strictEqual(menus.length, 1);
  assert.strictEqual(menus[0].attrs['aria-label'], 'Settings and help');
});

test('a token in charge: the pill says so, switching is off, and the fix fits what’s running', async () => {
  // The desktop app started from a terminal.
  let s = switcher({ accounts: TWO, envToken: 'GH_TOKEN' });
  await flush();
  assert.match(s.button.textContent, /\$GH_TOKEN/);
  s.button.click();
  await flush();
  assert.match(s.menu().textContent, /Quit Maussian and open it from the Dock or Finder/);
  assert.ok(!s.menu().children.some((c) => c.tag === 'code'));
  const other = s.menuItems().find((i) => /stephanie913/.test(i.textContent));
  assert.strictEqual(other.getAttribute('aria-disabled'), 'true');
  other.click();
  await flush();
  assert.deepStrictEqual(s.state.switched, []);
  // A checkout's npm run web in a browser.
  s = switcher({ accounts: TWO, envToken: 'GITHUB_TOKEN', browser: true });
  await flush();
  s.button.click();
  await flush();
  const code = s.menu().children.find((c) => c.tag === 'code');
  assert.strictEqual(code.textContent, 'env -u GH_TOKEN -u GITHUB_TOKEN npm run web -- --hosted');
});

test('an older installed helper that doesn’t report the token: a refused switch explains it, with maussian', async () => {
  const s = switcher({
    accounts: TWO,
    browser: true,
    onSwitch: () => ({ error: 'The value of the GH_TOKEN environment variable is being used for authentication.' }),
  });
  await flush();
  s.button.click();
  await flush();
  s.menuItems().find((i) => /stephanie913/.test(i.textContent)).click();
  await flush();
  assert.match(s.toasts[0], /Can’t switch accounts while \$GH_TOKEN is set\. Restart Maussian without it: maussian stop && env -u/);
  assert.match(s.button.textContent, /\$GH_TOKEN/);
});
