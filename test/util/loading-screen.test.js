require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pages = require('../../web/pages');

const ROOT = path.join(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'web', 'loading.js'), 'utf8');

test('the loading screen goes first on every browser page and knows how many scripts follow', () => {
  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
  // The page's own, plus the three put in front of them: this one, the bridge and the preload.
  const scripts = (html.match(/<script\b[^>]*\ssrc=/g) || []).length + 3;
  for (const hosted of [false, true]) {
    const out = pages.injectBridge(html, { hosted });
    const first = out.match(/<script\b[^>]*>/)[0];
    assert.strictEqual(first, `<script src="../web/loading.js" data-scripts="${scripts}">`);
    assert.ok(out.indexOf('../web/loading.js') < out.indexOf('../web/bridge.js'));
  }
});

// Just enough DOM to run web/loading.js and see what it does.
function element(tag) {
  return {
    tag, children: [], style: {}, attrs: {}, className: '', textContent: '', removed: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; },
  };
}
const all = (n) => [n, ...n.children.flatMap(all)];

// timers: setTimeout/setInterval callbacks by delay, fired by hand.
function run({ reduced = false, readyState = 'loading', scripts = 4 } = {}) {
  const listeners = {};
  const docListeners = {};
  const html = element('html');
  const timeouts = [];
  const intervals = [];
  let observerCb = null;
  const document = {
    readyState,
    body: null,
    currentScript: { getAttribute: (k) => (k === 'data-scripts' ? String(scripts) : null) },
    createElement: element,
    documentElement: html,
    addEventListener: (t, fn) => { docListeners[t] = fn; },
  };
  const sandbox = {
    document,
    matchMedia: () => ({ matches: reduced }),
    addEventListener: (t, fn) => { listeners[t] = fn; },
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms, cleared: false }); return timeouts.length; },
    clearTimeout: (id) => { if (id && timeouts[id - 1]) timeouts[id - 1].cleared = true; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return 1; },
    clearInterval: () => { intervals.length = 0; },
    PerformanceObserver: function (cb) { observerCb = cb; this.observe = () => {}; this.disconnect = () => { observerCb = null; }; },
    Math,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  const root = html.children[0];
  const nodes = all(root);
  const fire = (ms) => timeouts.filter((t) => t.ms === ms && !t.cleared).forEach((t) => { t.cleared = true; t.fn(); });
  return {
    root, listeners, docListeners, document, timeouts, intervals, fire,
    flakes: root.children.filter((c) => c.className === 'ml-flake'),
    status: nodes.find((n) => n.attrs.role === 'status'),
    bar: nodes.find((n) => n.attrs.role === 'progressbar'),
    tip: nodes.find((n) => n.className === 'ml-tip'),
    fetched: (names) => observerCb && observerCb({ getEntries: () => names.map((name) => ({ name, initiatorType: 'script' })) }),
  };
}

test('it paints on <html>, is announced once shown, and steps aside for a card', () => {
  const s = run();
  assert.strictEqual(s.root.id, 'maussian-loading');
  assert.ok(s.flakes.length > 0);
  assert.strictEqual(s.status.textContent, '');
  s.fire(250);
  assert.strictEqual(s.root.className, 'shown');
  assert.match(s.status.textContent, /^Loading Maussian/);
  s.listeners['maussian:card']();
  assert.strictEqual(s.root.className, 'shown gone');
  assert.strictEqual(s.root.attrs['aria-busy'], undefined);
  s.fire(400);
  assert.ok(s.root.removed);
});

test('the progress bar counts each script once, only while the page is parsing, and stops short until load', () => {
  const s = run({ scripts: 4 });
  s.fetched(['a.js', 'b.js', 'b.js']);
  assert.strictEqual(s.bar.attrs['aria-valuenow'], '50');
  s.fetched(['c.js', 'd.js', 'e.js']);
  assert.strictEqual(s.bar.attrs['aria-valuenow'], '95');
  s.document.readyState = 'interactive';
  s.fetched(['vs/editor.js']);
  assert.strictEqual(s.bar.attrs['aria-valuenow'], '95');
  s.fire(250);
  s.listeners.load();
  assert.strictEqual(s.bar.attrs['aria-valuenow'], '100');
});

test('the page behind is inert while it shows, and not after', () => {
  const s = run();
  s.document.body = element('body');
  s.docListeners.DOMContentLoaded();
  assert.strictEqual(s.document.body.attrs.inert, '');
  s.listeners.load();
  assert.strictEqual(s.document.body.attrs.inert, undefined);
});

test('a new tip every 6 seconds, and no timer left behind when it goes', () => {
  const s = run();
  const first = all(s.tip).map((n) => n.textContent).join('');
  assert.strictEqual(s.intervals[0].ms, 6000);
  s.intervals[0].fn();
  s.fire(400);
  assert.notStrictEqual(all(s.tip).map((n) => n.textContent).join(''), first);
  s.intervals[0].fn();
  s.listeners.load();
  assert.strictEqual(s.intervals.length, 0);
  assert.ok(s.timeouts.filter((t) => t.ms === 400).every((t) => t.cleared), 'the pending tip swap is cleared');
});

test('a page that loads before the delay never shows it', () => {
  const s = run();
  s.listeners.load();
  assert.ok(s.root.removed);
  assert.strictEqual(s.root.className, '');
});

test('already loaded: it goes at once; never loads: it gives up after 30 s', () => {
  assert.ok(run({ readyState: 'complete' }).root.removed);
  const s = run();
  s.fire(250);
  s.fire(30000);
  assert.strictEqual(s.root.className, 'shown gone');
});

test('no snow for people who asked for reduced motion', () => {
  assert.strictEqual(run({ reduced: true }).flakes.length, 0);
});
