require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'bridge.js'), 'utf8');
const INSTALL = 'curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const flush = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

// Just enough DOM for web/bridge.js to paint its cards.
function element(tag) {
  return {
    tag, children: [], style: {}, attrs: {}, textContent: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    appendChild(c) { this.children.push(c); return c; },
    set innerHTML(_v) { this.children = []; },
  };
}
const all = (node) => [node, ...node.children.flatMap(all)];

// An IndexedDB holding at most this browser's key record.
function fakeIndexedDb(store) {
  return {
    open() {
      const open = {};
      setImmediate(() => {
        open.result = {
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              get(k) { const req = { result: store[k] }; setImmediate(() => tx.oncomplete()); return req; },
              put(v, k) { store[k] = v; const req = {}; setImmediate(() => tx.oncomplete()); return req; },
            });
            return tx;
          },
          close() {},
        };
        open.onsuccess();
      });
      return open;
    },
  };
}

// The hosted page with no ticket. helper: what 127.0.0.1 answers (null for
// nothing); keys: the browser's IndexedDB contents. Timers are held, and run
// by hand with tick().
function hostedPage({ clipboard, userAgent = MAC, helper = null, keys = {}, idbFails = false, noStorage = false, touchPoints = 0 } = {}) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const selected = [];
  const timers = [];
  const replaced = [];
  const state = { helper, signIns: 0, now: 1e12, failNext: 0 };
  const document = {
    readyState: 'complete',
    currentScript: { getAttribute: (k) => (k === 'data-hosted' ? '1' : null) },
    body: element('body'),
    createElement: element,
    addEventListener() {},
    createRange: () => ({ selectNodeContents: (n) => selected.push(n) }),
  };
  const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const sandbox = {
    document,
    location: {
      hash: '', search: '', pathname: '/desktop/renderer/index.html', origin: 'https://desktop.maussian.ai',
      replace: (u) => replaced.push(u),
    },
    history: { replaceState() {} },
    sessionStorage: noStorage ? null : store(),
    localStorage: store(),
    navigator: { userAgent, clipboard, maxTouchPoints: touchPoints },
    Date: { now: () => state.now },
    fetch: (url) => {
      if (!state.helper) return Promise.reject(new TypeError('Failed to fetch'));
      if (url.endsWith('/__hello')) return ok({ app: 'maussian' });
      if (url.endsWith('/__challenge')) return ok({ challenge: 'c' });
      if (url.endsWith('/__session')) {
        state.signIns++;
        if (state.failNext) { state.failNext--; return Promise.resolve({ ok: false, status: 503 }); }
        return state.helper.refuse ? Promise.resolve({ ok: false, status: 401 }) : ok({ ticket: 't'.repeat(43) });
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    },
    indexedDB: idbFails ? { open() { const o = {}; setImmediate(() => { o.error = new Error('blocked'); o.onerror(); }); return o; } } : fakeIndexedDb(keys),
    crypto: { subtle: { sign: () => Promise.resolve(new ArrayBuffer(8)) } },
    TextEncoder, btoa, atob, Event: class { constructor(t) { this.type = t; } },
    dispatchEvent() {},
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {}; },
    AbortController, console,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  const view = () => {
    const nodes = all(document.body);
    return {
      text: nodes.map((n) => n.textContent).filter(Boolean),
      pre: nodes.filter((n) => n.tag === 'pre'),
      button: nodes.find((n) => n.tag === 'button'),
      live: nodes.find((n) => n.style.cssText && /border-top/.test(n.style.cssText)),
    };
  };
  // Runs the watch loop's next check.
  const tick = async () => {
    const i = timers.findIndex((t) => t.ms === 3000);
    if (i < 0) return false;
    timers.splice(i, 1)[0].fn();
    await flush();
    return true;
  };
  return { view, tick, state, keys, replaced, selected, sandbox, timers };
}

test('with no helper, the hosted card walks a Mac user through Terminal, the install line and the browser’s prompt', async () => {
  const page = hostedPage();
  await flush();
  const v = page.view();
  assert.ok(v.text.includes('Connect your computer'), v.text.join('\n'));
  assert.ok(v.text.some((t) => /press ⌘ Space, type Terminal/.test(t)));
  assert.strictEqual(v.pre[0].textContent, INSTALL);
  assert.ok(v.text.some((t) => /reach devices on your local network, click Allow/.test(t)));
  assert.ok(v.text.some((t) => /Already installed\? Run maussian start/.test(t)));
  assert.strictEqual(v.live.textContent, 'Waiting for Maussian on this computer…');
  assert.strictEqual(v.button.attrs['aria-label'], 'Copy command');
});

test('the tab it started from connects by itself: helper first, then the key the installer’s tab saves', async () => {
  const page = hostedPage();
  await flush();
  page.state.helper = {};
  await page.tick();
  let v = page.view();
  assert.ok(v.text.includes('Almost there'), v.text.join('\n'));
  assert.strictEqual(v.pre[0].textContent, 'maussian start');
  assert.deepStrictEqual(page.replaced, []);
  page.keys.browser = { browserId: 'b1', privateKey: {} };
  await page.tick();
  assert.strictEqual(page.state.signIns, 1);
  assert.deepStrictEqual(page.replaced, ['/desktop/renderer/index.html']);
  assert.strictEqual(page.sandbox.sessionStorage.getItem('maussian.ticket'), 't'.repeat(43));
});

test('a key the helper refuses isn’t tried again; it waits for a new pairing', async () => {
  const page = hostedPage({ helper: { refuse: true }, keys: { browser: { browserId: 'old', privateKey: {} } } });
  await flush();
  await page.tick();
  await page.tick();
  assert.ok(page.view().text.includes('Almost there'));
  const tried = page.state.signIns;
  await page.tick();
  assert.strictEqual(page.state.signIns, tried, 'not retried with the same key');
  page.state.helper.refuse = false;
  page.keys.browser = { browserId: 'new', privateKey: {} };
  await page.tick();
  assert.deepStrictEqual(page.replaced, ['/desktop/renderer/index.html']);
});

test('Windows gets the desktop app, not an install line it can’t run', async () => {
  const page = hostedPage({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0' });
  await flush();
  const v = page.view();
  assert.ok(v.text.some((t) => /use the Maussian desktop app/.test(t)));
  assert.strictEqual(v.pre.length, 0);
  assert.strictEqual(await page.tick(), false, 'no watching');
});

test('Safari is told up front to use another browser', async () => {
  const page = hostedPage({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' });
  await flush();
  assert.ok(page.view().text.some((t) => /Safari can’t connect/.test(t)));
});

test('Copy puts the command on the clipboard and says so to screen readers', async () => {
  let copied;
  const page = hostedPage({ clipboard: { writeText: (s) => { copied = s; return Promise.resolve(); } } });
  await flush();
  const v = page.view();
  v.button.onclick();
  await flush();
  assert.strictEqual(copied, INSTALL);
  assert.strictEqual(v.button.textContent, 'Copied');
  assert.ok(page.view().text.includes('Copied the command.'));
});

test('a refused clipboard selects the command and says which keys copy it', async () => {
  const page = hostedPage({ clipboard: { writeText: () => Promise.reject(new Error('denied')) }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0' });
  await flush();
  const v = page.view();
  v.button.onclick();
  await flush();
  assert.deepStrictEqual(page.selected, [v.pre[0]]);
  assert.strictEqual(v.button.textContent, 'Press Ctrl+C');
  assert.ok(page.view().text.includes('The command is selected. Press Ctrl+C to copy it.'));
  assert.ok(v.text.some((t) => /press Ctrl\+Alt\+T/.test(t)), 'Linux gets its own terminal step');
});

test('a sign-in that fails for any reason but 401 is tried again with the same key', async () => {
  const page = hostedPage({ helper: {}, keys: { browser: { browserId: 'b1', privateKey: {} } } });
  page.state.failNext = 2;
  await flush();
  assert.strictEqual(page.state.signIns, 2, 'the load and the first check, both 503');
  assert.deepStrictEqual(page.replaced, []);
  assert.ok(page.view().text.includes('Almost there'));
  await page.tick();
  assert.strictEqual(page.state.signIns, 3, 'the same key again');
  assert.deepStrictEqual(page.replaced, ['/desktop/renderer/index.html']);
});

test('storage this browser won’t open counts as not paired yet, not an error', async () => {
  const page = hostedPage({ helper: {}, idbFails: true });
  await flush();
  await page.tick();
  assert.ok(page.view().text.includes('Almost there'), page.view().text.join('\n'));
  assert.strictEqual(page.state.signIns, 0);
});

test('after 30 minutes it stops checking and says to reload', async () => {
  const page = hostedPage();
  await flush();
  page.state.now += 31 * 60 * 1000;
  await page.tick();
  assert.match(page.view().live.textContent, /^Stopped waiting/);
  assert.strictEqual(await page.tick(), false, 'no more checks');
});

test('phones and iPads (even asking for the desktop site) are told it runs on a computer', async () => {
  for (const [ua, touch] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 0],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 5],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36', 5],
  ]) {
    const page = hostedPage({ userAgent: ua, touchPoints: touch });
    await flush();
    const v = page.view();
    assert.ok(v.text.some((t) => /on a Mac or Linux computer/.test(t)), ua);
    assert.strictEqual(v.pre.length, 0, ua);
    assert.strictEqual(await page.tick(), false, `${ua}: no watching`);
  }
});

test('a tab without session storage says so instead of reloading in a loop', async () => {
  const page = hostedPage({ noStorage: true });
  await flush();
  assert.ok(page.view().text.includes('This browser is blocking storage'), page.view().text.join('\n'));
  assert.strictEqual(await page.tick(), false);
});

test('the Copy feedback clears itself', async () => {
  const page = hostedPage({ clipboard: { writeText: () => Promise.resolve() } });
  await flush();
  const v = page.view();
  v.button.onclick();
  await flush();
  page.timers.filter((t) => t.ms === 3000).forEach((t) => t.fn());
  assert.strictEqual(v.button.textContent, 'Copy');
  assert.ok(!page.view().text.includes('Copied the command.'));
});
