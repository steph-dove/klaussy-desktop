require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'renderer', 'theme.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// theme.js with a saved preset; browser: run as in a browser tab whose
// prefers-color-scheme is dark or light; systemDark: what the helper/app says.
function load({ saved, browser = null, systemDark = false, legacy = false }) {
  const vars = {};
  const listeners = [];
  const sandbox = {
    document: {
      documentElement: { style: { setProperty: (k, v) => { vars[k] = v; } } },
      body: { classList: { toggle() {} } },
    },
    klaus: { ui: {
      getTheme: () => Promise.resolve(saved),
      setTheme() {},
      getSystemTheme: () => Promise.resolve(systemDark),
      onSystemThemeChanged() {},
      onThemeChanged() {},
    } },
    CustomEvent: class {}, dispatchEvent() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  sandbox.window = sandbox;
  if (browser) {
    sandbox.__maussianProcess = {};
    const query = legacy
      ? { matches: browser === 'dark', addListener: (fn) => listeners.push(fn) }
      : { matches: browser === 'dark', addEventListener: (_t, fn) => listeners.push(fn) };
    sandbox.matchMedia = () => query;
  }
  vm.runInNewContext(SOURCE, sandbox);
  sandbox.ThemeManager.init();
  const tm = sandbox.ThemeManager;
  return { vars, tm, change: (dark) => listeners.forEach((fn) => fn({ matches: dark })) };
}

const bgOf = (tm, preset) => tm.cssVars(preset)['--bg'];

test('in a browser, Match System follows the browser’s light/dark setting, not the helper', async () => {
  const dark = load({ saved: { preset: 'system' }, browser: 'dark', systemDark: false });
  await flush();
  assert.strictEqual(dark.vars['--bg'], bgOf(dark.tm, 'dark'));
  dark.change(false);
  assert.strictEqual(dark.vars['--bg'], bgOf(dark.tm, 'light'), 'and follows a change');
  const light = load({ saved: { preset: 'system' }, browser: 'light' });
  await flush();
  assert.strictEqual(light.vars['--bg'], bgOf(light.tm, 'light'));
});

test('the desktop app still asks the main process', async () => {
  const app = load({ saved: { preset: 'system' }, systemDark: true });
  await flush();
  assert.strictEqual(app.vars['--bg'], bgOf(app.tm, 'dark'));
});

test('with nothing saved, a browser opens dark', async () => {
  const fresh = load({ saved: undefined, browser: 'light' });
  await flush();
  assert.strictEqual(fresh.vars['--bg'], bgOf(fresh.tm, 'dark'));
});

test('older Safari (addListener only) still follows a change', async () => {
  const t = load({ saved: { preset: 'system' }, browser: 'dark', legacy: true });
  await flush();
  t.change(false);
  assert.strictEqual(t.vars['--bg'], bgOf(t.tm, 'light'));
});
