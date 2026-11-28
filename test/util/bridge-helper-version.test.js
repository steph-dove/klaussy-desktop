require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'bridge.js'), 'utf8');

function element(tag) {
  return {
    tag, children: [], style: {}, attrs: {}, textContent: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; },
  };
}
const all = (node) => [node, ...node.children.flatMap(all)];

// A hosted tab already signed in, bound to a helper that answers /__bind with
// `bind`; release: the data-helper-release the build wrote into the page.
function boundPage({ bind, release = '0.34.0', dismissed = null, hosted = true } = {}) {
  const store = new Map([['maussian.ticket', 't'.repeat(43)], ['maussian.port', '43117']]);
  if (dismissed) store.set('maussian.update-dismissed', dismissed);
  const session = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const document = {
    readyState: 'complete',
    currentScript: { getAttribute: (k) => ({ 'data-hosted': hosted ? '1' : null, 'data-helper-release': release })[k] ?? null },
    body: element('body'),
    createElement: element,
    addEventListener() {},
  };
  class XMLHttpRequest {
    open(_m, url) { this.url = url; }
    setRequestHeader() {}
    send() { this.status = 200; this.responseText = JSON.stringify({ winId: 1, page: 'index.html', query: '', platform: 'darwin', home: '/Users/me', ...bind }); }
  }
  const sockets = [];
  class WebSocket { constructor() { this.readyState = 0; sockets.push(this); } send() {} close() {} }
  const sandbox = {
    document,
    location: { hash: '', search: '', pathname: '/desktop/renderer/index.html', origin: 'https://desktop.maussian.ai', protocol: 'https:', replace() {} },
    history: { replaceState() {} },
    sessionStorage: session,
    localStorage: session,
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/140.0' },
    XMLHttpRequest, WebSocket, TextEncoder, btoa, atob,
    Event: class { constructor(t) { this.type = t; } },
    dispatchEvent() {}, addEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    AbortController, console, Date,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  const nodes = () => all(document.body);
  return {
    helper: sandbox.__maussianHelper,
    ipc: sandbox.__maussianRequire('electron').ipcRenderer,
    card: () => nodes().find((n) => n.attrs['aria-label'] === 'Maussian update' && !n.removed),
    text: () => nodes().filter((n) => !n.removed).map((n) => n.textContent).join(' | '),
    session,
    // A reply from the helper over the socket.
    reply: (msg) => sockets[0].onmessage({ data: JSON.stringify(msg) }),
  };
}

test('the helper’s version and channels come from /__bind', () => {
  const page = boundPage({ bind: { version: '0.34.0', handles: ['list-tasks', 'check-dependencies'] } });
  assert.strictEqual(page.helper.version, '0.34.0');
  assert.strictEqual(page.helper.has('list-tasks'), true);
  assert.strictEqual(page.helper.has('check-dependencies-quick'), false);
});

test('a call the helper has no handler for says to update; it always goes to the helper', async () => {
  // Not in the list from /__bind, but the helper decides: it may have registered it since.
  const page = boundPage({ bind: { version: '0.34.0', handles: ['list-tasks'] } });
  const refused = page.ipc.invoke('agent-login-terminal', { agentId: 'claude' });
  page.reply({ t: 'res', id: 1, ok: false, error: "No handler registered for 'agent-login-terminal'" });
  await assert.rejects(refused, (err) => {
    assert.strictEqual(err.code, 'MAUSSIAN_HELPER_OUTDATED');
    assert.match(err.message, /maussian update/);
    return true;
  });
  const later = page.ipc.invoke('registered-after-bind');
  page.reply({ t: 'res', id: 2, ok: true, value: 42 });
  assert.strictEqual(await later, 42);
  const other = page.ipc.invoke('list-tasks');
  page.reply({ t: 'res', id: 3, ok: false, error: 'boom' });
  await assert.rejects(other, (err) => !err.code && /Error: boom$/.test(err.message));
});

test('a helper from before the handshake counts as 0.33.0 and handles anything (its own refusals still apply)', () => {
  const page = boundPage({ bind: {}, release: '0.33.0' });
  assert.strictEqual(page.helper.version, '0.33.0');
  assert.strictEqual(page.helper.has('check-dependencies-quick'), true);
  assert.strictEqual(page.card(), undefined, 'no update card when it is the newest');
});

test('an older helper gets a card with maussian update; a current one doesn’t', () => {
  const old = boundPage({ bind: { version: '0.33.0', handles: [] }, release: '0.34.0' });
  assert.ok(old.card(), 'card shown');
  assert.match(old.text(), /Maussian 0\.34\.0 is out \(this computer has 0\.33\.0\)/);
  assert.match(old.text(), /maussian update/);
  assert.strictEqual(boundPage({ bind: { version: '0.34.0', handles: [] }, release: '0.34.0' }).card(), undefined);
  assert.strictEqual(boundPage({ bind: { version: '0.35.0', handles: [] }, release: '0.34.0' }).card(), undefined);
  assert.strictEqual(boundPage({ bind: { version: '0.33.9', handles: [] }, release: '0.33.10' }).card() !== undefined, true, 'compared by number');
});

test('dismissing the card hides it for that version in this tab', () => {
  const page = boundPage({ bind: { version: '0.33.0', handles: [] }, release: '0.34.0' });
  const close = all(page.card()).find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Dismiss');
  close.onclick();
  assert.strictEqual(page.session.getItem('maussian.update-dismissed'), '0.34.0');
  assert.strictEqual(boundPage({ bind: { version: '0.33.0', handles: [] }, release: '0.34.0', dismissed: '0.34.0' }).card(), undefined);
  assert.ok(boundPage({ bind: { version: '0.33.0', handles: [] }, release: '0.35.0', dismissed: '0.34.0' }).card(), 'a newer release shows again');
});

test('no card on the helper’s own page, or when the build didn’t say what’s released', () => {
  assert.strictEqual(boundPage({ bind: { version: '0.33.0', handles: [] }, hosted: false }).card(), undefined);
  assert.strictEqual(boundPage({ bind: { version: '0.33.0', handles: [] }, release: '' }).card(), undefined);
});

test('a prerelease helper is older than its release, not the other way round', () => {
  assert.ok(boundPage({ bind: { version: '0.34.0-rc1', handles: [] }, release: '0.34.0' }).card());
  assert.strictEqual(boundPage({ bind: { version: '0.34.0', handles: [] }, release: '0.34.0-rc2' }).card(), undefined);
  assert.ok(boundPage({ bind: { version: '0.34.0-rc1', handles: [] }, release: '0.34.0-rc2' }).card());
  assert.strictEqual(boundPage({ bind: { version: 'nonsense', handles: [] }, release: '0.34.0' }).card(), undefined);
});
