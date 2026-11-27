require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'bridge.js'), 'utf8');

// Just enough DOM for web/bridge.js to paint its connect card.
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

// The hosted page with no helper on 127.0.0.1: every probe is refused.
async function hostedCard({ clipboard, userAgent = 'Mozilla/5.0 (Macintosh)' } = {}) {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const selected = [];
  const document = {
    readyState: 'complete',
    currentScript: { getAttribute: (k) => (k === 'data-hosted' ? '1' : null) },
    body: element('body'),
    createElement: element,
    addEventListener() {},
    createRange: () => ({ selectNodeContents: (n) => selected.push(n) }),
  };
  const sandbox = {
    document,
    location: { hash: '', search: '', pathname: '/desktop/renderer/index.html', origin: 'https://preview.example' },
    history: { replaceState() {} },
    sessionStorage: store(),
    localStorage: store(),
    navigator: { userAgent, clipboard },
    fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    AbortController, setTimeout, clearTimeout, console,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  const nodes = all(document.body);
  return {
    text: nodes.map((n) => n.textContent).filter(Boolean),
    pre: nodes.find((n) => n.tag === 'pre'),
    button: nodes.find((n) => n.tag === 'button'),
    status: nodes.find((n) => n.attrs.role === 'status'),
    selected,
  };
}

test('with no helper, the hosted card shows the installer for desktop.maussian.ai, whatever the page’s host', async () => {
  const card = await hostedCard();
  assert.ok(card.text.includes('Connect your computer'), card.text.join('\n'));
  assert.strictEqual(card.pre.textContent, 'curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh');
  assert.ok(card.text.some((t) => /Already installed\? Run maussian start/.test(t)));
  assert.strictEqual(card.button.attrs['aria-label'], 'Copy command');
});

test('Copy puts the command on the clipboard and says so to screen readers', async () => {
  let copied;
  const card = await hostedCard({ clipboard: { writeText: (s) => { copied = s; return Promise.resolve(); } } });
  card.button.onclick();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(copied, card.pre.textContent);
  assert.strictEqual(card.button.textContent, 'Copied');
  assert.strictEqual(card.status.textContent, 'Copied the command.');
});

test('a refused clipboard selects the command and says which keys copy it', async () => {
  const card = await hostedCard({ clipboard: { writeText: () => Promise.reject(new Error('denied')) }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
  card.button.onclick();
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(card.selected, [card.pre]);
  assert.strictEqual(card.button.textContent, 'Press Ctrl+C');
  assert.strictEqual(card.status.textContent, 'The command is selected. Press Ctrl+C to copy it.');
});
