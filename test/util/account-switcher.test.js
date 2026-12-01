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
      tag, children: [], attrs: {}, style: {},
      parent: null, handlers: {}, type: '', title: '',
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
  const button = element('button');
  const sidebar = element('div');
  sidebar.appendChild(button);
  body.appendChild(sidebar);
  const ids = { 'btn-prefs': button, sidebar };
  const document = {
    body, documentElement: html,
    getElementById: (id) => ids[id] || null,
    createElement: element,
    createElementNS: (_ns, tag) => element(tag),
    addEventListener: (t, fn) => { listeners.document[t] = fn; },
    removeEventListener: (t) => { delete listeners.document[t]; },
    get activeElement() { return focused; },
  };
  return { document, body, button, html, listeners };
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

// ---- window-color.js: where the top bar is ------------------------------------

function titlebarFor(platform, browser) {
  const dom = makeDom();
  run(COLOR, dom, { ui: { platform, getWindowColor: () => Promise.resolve(null), onWindowColorChanged() {} } },
    browser ? { __maussianProcess: {} } : {});
  return dom.body.classList.contains('custom-titlebar');
}

test('only the macOS desktop app has a top bar; a browser tab never does, whatever the helper runs on', () => {
  assert.strictEqual(titlebarFor('darwin', false), true);
  assert.strictEqual(titlebarFor('win32', false), false);
  assert.strictEqual(titlebarFor('darwin', true), false);
  assert.strictEqual(titlebarFor('linux', true), false);
});

// ---- account-switcher.js --------------------------------------------------------

function forgeApi(list, state, key, onSwitch) {
  return {
    listAccounts: async () => {
      state.reads[key] = (state.reads[key] || 0) + 1;
      if (state.slow) await new Promise((r) => setTimeout(r, 30));
      if (state.cliErrors && state.cliErrors[key]) return { accounts: [], error: state.cliErrors[key] };
      const r = { accounts: state[key].map((a) => ({ ...a })) };
      if (key === 'gh' && state.envToken !== undefined) r.envToken = state.envToken;
      return r;
    },
    switchAccount: async (...args) => {
      state.switched.push([key, ...args]);
      if (onSwitch) return onSwitch(args, state);
      state[key].forEach((a) => { a.active = (a.id || a.username) === args[0]; });
      return { ok: true };
    },
  };
}

function switcher({ gh = [], glab, bitbucket, azure, onSwitch = {}, envToken, browser = false, slow = false } = {}) {
  const dom = makeDom();
  const state = { gh: gh.map((a) => ({ ...a })), glab: (glab || []).map((a) => ({ ...a })),
    bitbucket: (bitbucket || []).map((a) => ({ ...a })), azure: (azure || []).map((a) => ({ ...a })),
    reads: {}, switched: [], logins: [], envToken, slow };
  const calls = [];
  const klaus = {
    gh: forgeApi(gh, state, 'gh', onSwitch.gh),
    ui: { openPreferences: () => calls.push('preferences') },
  };
  if (glab) klaus.glab = forgeApi(glab, state, 'glab', onSwitch.glab);
  if (bitbucket) klaus.bitbucket = forgeApi(bitbucket, state, 'bitbucket', onSwitch.bitbucket);
  if (azure) klaus.azure = forgeApi(azure, state, 'azure', onSwitch.azure);
  const toasts = [];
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
  const menus = () => dom.body.children.filter((c) => c.classes.has('settings-menu'));
  const menu = () => menus()[0];
  const menuItems = () => (menu() ? menu().children.filter((c) => c.tag === 'button') : []);
  const item = (re) => menuItems().find((i) => re.test(i.textContent));
  const heads = () => menu().children.filter((c) => c.classes.has('settings-menu-head')).map((c) => c.textContent);
  const open = async () => { dom.button.click(); await flush(); };
  return { dom, state, events, toasts, button: dom.button, menu, menus, menuItems, item, heads, open, calls };
}

const TWO = [{ username: 'steph-dove', active: true, valid: true }, { username: 'stephanie913', active: false, valid: true }];
const SETTINGS = ['Preferences…', 'Theme…', 'Setup check…', 'MCP servers…',
  'Keyboard shortcuts', 'How to use Maussian', 'Logs', 'About Maussian'];

test('the gear names the GitHub account in use, and flags a signed-out one', async () => {
  let s = switcher({ gh: TWO });
  await flush();
  assert.match(s.button.getAttribute('aria-label'), /GitHub: steph-dove/);
  assert.ok(!s.button.classes.has('is-warning'));
  s = switcher({ gh: [{ username: 'old', active: true, valid: false }] });
  await flush();
  assert.ok(s.button.classes.has('is-warning'));
  assert.match(s.button.getAttribute('aria-label'), /GitHub account old is signed out/);
  assert.match(s.button.title, /signed out/);
});

test('the menu has every forge with accounts, then the settings a browser tab has no app menu for', async () => {
  const s = switcher({
    gh: TWO,
    glab: [{ username: 'gl-me', hostname: 'gitlab.example.com', active: true }],
    bitbucket: [],
    azure: [{ id: 'az1', user: 'Steph', active: true }],
  });
  await s.open();
  assert.deepStrictEqual(s.heads(), ['GitHub', 'GitLab', 'Azure DevOps'], 'no Bitbucket heading with no accounts');
  const labels = s.menuItems().map((i) => i.textContent);
  assert.deepStrictEqual(labels.slice(-SETTINGS.length), SETTINGS);
  assert.ok(labels.includes('✓gl-me (gitlab.example.com)'));
  assert.ok(labels.includes('Git accounts (add, remove, other forges)…'));
  assert.ok(s.menu().children.some((c) => c.attrs.role === 'separator'));
});

test('every settings item works, and a failing one says so', async () => {
  const s = switcher({ gh: TWO });
  for (const label of SETTINGS) {
    await s.open();
    s.menuItems().find((i) => i.textContent === label).click();
  }
  await s.open();
  s.item(/^Git accounts/).click();
  assert.deepStrictEqual(s.calls, ['preferences', 'theme', 'setup', 'mcp', 'shortcuts', 'howto', 'about', 'accounts']);
  assert.match(s.toasts[0], /log viewer broke/);
});

test('with no GitHub account the menu offers to sign in', async () => {
  const s = switcher({ gh: [] });
  await s.open();
  s.item(/^Sign in to GitHub/).click();
  assert.strictEqual(s.state.logins.length, 1);
});

test('switching GitHub rereads and says so with a forge event', async () => {
  const s = switcher({ gh: TWO });
  await s.open();
  s.item(/stephanie913/).click();
  await flush();
  assert.deepStrictEqual(s.state.switched, [['gh', 'stephanie913']]);
  assert.match(s.button.getAttribute('aria-label'), /GitHub: stephanie913/);
  const e = s.events.at(-1);
  assert.strictEqual(e.type, 'maussian:forge-account-changed');
  assert.deepStrictEqual({ ...e.detail }, { forge: 'github', username: 'stephanie913', from: 'settings-menu' });
});

test('switching GitLab, Bitbucket and Azure passes what each needs and names the forge', async () => {
  const s = switcher({
    gh: TWO,
    glab: [{ username: 'a', hostname: 'gitlab.com', active: true }, { username: 'b', active: false }],
    bitbucket: [{ username: 'c', active: true }, { username: 'd', hostname: 'bb.example.com', active: false }],
    azure: [{ id: 'az1', user: 'E', active: true }, { id: 'az2', user: 'F', active: false }],
  });
  await s.open();
  s.item(/^b$/).click();
  await flush();
  await s.open();
  s.item(/^d \(bb\.example\.com\)$/).click();
  await flush();
  await s.open();
  s.item(/^F$/).click();
  await flush();
  assert.deepStrictEqual(s.state.switched, [
    ['glab', 'b', 'gitlab.com'], ['bitbucket', 'd', 'bb.example.com'], ['azure', 'az2']]);
  assert.deepStrictEqual(s.events.map((e) => e.detail.forge), ['gitlab', 'bitbucket', 'azure']);
  assert.strictEqual(s.events.at(-1).detail.username, 'F');
});

test('a failed switch names the forge; Azure’s ok:false counts as a failure', async () => {
  const s = switcher({
    gh: TWO,
    azure: [{ id: 'az1', user: 'E', active: true }, { id: 'az2', user: 'F', active: false }],
    onSwitch: { gh: () => { throw new Error('ipc gone'); }, azure: () => ({ ok: false }) },
  });
  await s.open();
  s.item(/stephanie913/).click();
  await flush();
  await s.open();
  s.item(/^F$/).click();
  await flush();
  assert.match(s.toasts[0], /Couldn’t switch to stephanie913 on GitHub: ipc gone/);
  assert.match(s.toasts[1], /Couldn’t switch to F on Azure DevOps: account not found/);
  assert.strictEqual(s.events.length, 0);
});

test('a signed-out account signs in instead of switching: GitHub here, other forges in Git accounts', async () => {
  const s = switcher({
    gh: [{ username: 'a', active: true, valid: true }, { username: 'b', active: false, valid: false }],
    glab: [{ username: 'g', active: false, valid: false }],
  });
  await s.open();
  s.menuItems().find((i) => i.children.some((c) => c.textContent === 'b')).click();
  await flush();
  assert.strictEqual(s.state.switched.length, 0, 'no switch into a broken account');
  assert.strictEqual(s.state.logins.length, 1);
  // They signed in as b: it's valid now, and gh made it active.
  s.state.gh = [{ username: 'a', active: false, valid: true }, { username: 'b', active: true, valid: true }];
  s.state.logins[0].onSuccess();
  await flush();
  assert.strictEqual(s.events.at(-1).detail.username, 'b');
  await s.open();
  s.menuItems().find((i) => i.children.some((c) => c.textContent === 'g')).click();
  assert.deepStrictEqual(s.calls, ['accounts']);
});

test('gh asking for a login on switch opens the sign-in', async () => {
  const s = switcher({ gh: TWO, onSwitch: { gh: () => ({ needsLogin: true }) } });
  await s.open();
  s.item(/stephanie913/).click();
  await flush();
  assert.strictEqual(s.state.logins.length, 1);
  assert.strictEqual(s.toasts.length, 0);
});

test('a change from the Git accounts dialog rereads; the menu’s own event doesn’t loop', async () => {
  const s = switcher({ gh: TWO });
  await flush();
  const before = s.state.reads.gh;
  s.dom.listeners.window['maussian:forge-account-changed']({ detail: { forge: 'gitlab', from: 'git-accounts' } });
  await flush();
  assert.strictEqual(s.state.reads.gh, before + 1);
  s.dom.listeners.window['maussian:forge-account-changed']({ detail: { forge: 'github', from: 'settings-menu' } });
  await flush();
  assert.strictEqual(s.state.reads.gh, before + 1);
});

test('one menu even when clicked twice while it loads; keys move and close it', async () => {
  const s = switcher({ gh: TWO, slow: true });
  await flush();
  s.button.click();
  s.button.click();
  await new Promise((r) => setTimeout(r, 80));
  await flush();
  assert.strictEqual(s.menus().length, 1);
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
  assert.strictEqual(s.dom.document.activeElement, s.button, 'focus back on the gear');
  assert.strictEqual(s.button.getAttribute('aria-expanded'), 'false');
});

test('a second click closes the menu, and so does a click outside it', async () => {
  const s = switcher({ gh: TWO });
  await s.open();
  assert.ok(s.menu());
  s.button.click();
  assert.strictEqual(s.menu(), undefined);
  await s.open();
  s.dom.listeners.document.mousedown({ target: s.dom.body });
  assert.strictEqual(s.menu(), undefined);
});

test('a focus reread is throttled; opening the menu always reads', async () => {
  const s = switcher({ gh: TWO });
  await flush();
  const before = s.state.reads.gh;
  s.dom.listeners.window.focus();
  await flush();
  assert.strictEqual(s.state.reads.gh, before);
  await s.open();
  assert.strictEqual(s.state.reads.gh, before + 1);
});

test('a token in charge: the gear says so, GitHub switching is off, and the fix fits what’s running', async () => {
  // The desktop app started from a terminal.
  let s = switcher({ gh: TWO, envToken: 'GH_TOKEN' });
  await s.open();
  assert.ok(s.button.classes.has('is-warning'));
  assert.match(s.button.getAttribute('aria-label'), /\$GH_TOKEN/);
  assert.match(s.menu().textContent, /Quit Maussian and open it from the Dock or Finder/);
  assert.ok(!s.menu().children.some((c) => c.tag === 'code'));
  const other = s.item(/stephanie913/);
  assert.strictEqual(other.getAttribute('aria-disabled'), 'true');
  other.click();
  await flush();
  assert.deepStrictEqual(s.state.switched, []);
  // A checkout's npm run web in a browser.
  s = switcher({ gh: TWO, envToken: 'GITHUB_TOKEN', browser: true });
  await s.open();
  const code = s.menu().children.find((c) => c.tag === 'code');
  assert.strictEqual(code.textContent, 'env -u GH_TOKEN -u GITHUB_TOKEN npm run web -- --hosted');
});

test('an older installed helper that doesn’t report the token: a refused switch explains it, with maussian', async () => {
  const s = switcher({
    gh: TWO,
    browser: true,
    onSwitch: { gh: () => ({ error: 'The value of the GH_TOKEN environment variable is being used for authentication.' }) },
  });
  await s.open();
  s.item(/stephanie913/).click();
  await flush();
  assert.match(s.toasts[0], /Can’t switch accounts while \$GH_TOKEN is set\. Restart Maussian without it: maussian stop && env -u/);
  assert.match(s.button.getAttribute('aria-label'), /\$GH_TOKEN/);
});

test('an account list that can’t be read shows on the gear and in the menu, not as no accounts', async () => {
  const s = switcher({ gh: TWO, glab: [] });
  s.state.glab = null; // the read throws
  await flush();
  await s.open();
  assert.ok(s.button.classes.has('is-warning'));
  assert.match(s.button.getAttribute('aria-label'), /Couldn’t read GitLab accounts/);
  assert.deepEqual(s.heads(), ['GitHub', 'GitLab']);
  assert.match(s.menu().textContent, /Couldn’t read these accounts/);
});

test('a forge that isn’t set up (its CLI reports an error) is quiet, not a warning', async () => {
  const s = switcher({ gh: TWO, glab: [] });
  s.state.cliErrors = { glab: 'glab: command not found' };
  await s.open();
  assert.ok(!s.button.classes.has('is-warning'));
  assert.deepEqual(s.heads(), ['GitHub'], 'no GitLab section with no accounts');
});

test('without forge APIs the gear still opens the settings', async () => {
  const dom = makeDom();
  const calls = [];
  run(SWITCHER, dom, { ui: { openPreferences: () => calls.push('preferences') } }, { A11y: { announce() {} } });
  dom.button.click();
  await flush();
  const menu = dom.body.children.find((c) => c.classes.has('settings-menu'));
  const first = menu.children.find((c) => c.tag === 'button');
  assert.strictEqual(first.textContent, 'Preferences…');
  first.click();
  assert.deepStrictEqual(calls, ['preferences']);
});
