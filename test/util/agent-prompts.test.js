const { fakeApp, electronStub } = require('../setup');

const test = require('node:test');
const assert = require('node:assert/strict');

const { ensureWorktreeConsentSync, askWorktreeConsent, getStored } = require('../../main/util/agent-consent');
const { beginSession, confirmOverlap, activeCount } = require('../../main/util/agent-concurrency');
const { prepareAgentStart } = require('../../main/util/agent-start');

let n = 0;
const worktree = () => '/work/prompts-' + (++n);

// Answers every prompt with `button`, recording what was asked.
function answer(button) {
  const asked = [];
  electronStub.dialog.showMessageBox = async (opts) => { asked.push(opts.title); return { response: button }; };
  electronStub.dialog.showMessageBoxSync = (opts) => { asked.push('sync: ' + opts.title); return button; };
  return asked;
}

function inBrowser(fn) {
  fakeApp.isWebHelper = true;
  try { return fn(); } finally { delete fakeApp.isWebHelper; }
}

// ---- worktree trust (Antigravity) ----------------------------------------------

test('in the browser an unanswered trust question cancels, and nothing is saved', () => {
  const wt = worktree();
  const asked = answer(0);
  const r = inBrowser(() => ensureWorktreeConsentSync('antigravity', wt));
  assert.deepEqual(r, { allowed: false, trust: false });
  assert.equal(getStored(wt, 'antigravity'), null, 'no silent yes saved');
  assert.deepEqual(asked, [], 'no blocking dialog in the browser');
});

test('asking first (the browser way) saves the answer the spawn then uses', async () => {
  const wt = worktree();
  const asked = answer(0);
  await askWorktreeConsent('antigravity', wt);
  assert.equal(getStored(wt, 'antigravity'), 'allow');
  assert.deepEqual(inBrowser(() => ensureWorktreeConsentSync('antigravity', wt)), { allowed: true, trust: true });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^Allow Antigravity.* in this worktree\?$/);
});

test('two starts asking at once share one prompt', async () => {
  const wt = worktree();
  const asked = answer(0);
  const answers = await Promise.all([askWorktreeConsent('antigravity', wt), askWorktreeConsent('antigravity', wt)]);
  assert.equal(asked.length, 1);
  assert.deepEqual(answers, ['allow', 'allow']);
});

test('a no applies to this start only: never saved, so a Cancel the helper gave itself can’t stick', async () => {
  const wt = worktree();
  answer(1);
  assert.equal(await askWorktreeConsent('antigravity', wt), 'deny');
  assert.equal(getStored(wt, 'antigravity'), null);
  const asked = answer(0);
  assert.equal(await askWorktreeConsent('antigravity', wt), 'allow', 'asked again next time');
  assert.equal(asked.length, 1);
});

test('the desktop still asks with its blocking dialog when nothing was asked first', () => {
  const wt = worktree();
  const asked = answer(0);
  assert.deepEqual(ensureWorktreeConsentSync('antigravity', wt), { allowed: true, trust: true });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^sync: Allow Antigravity/);
});

test('agents without a trust gate never ask', async () => {
  const asked = answer(1);
  await askWorktreeConsent('claude', worktree());
  assert.deepEqual(ensureWorktreeConsentSync('claude', worktree()), { allowed: true, trust: false });
  assert.deepEqual(asked, []);
});

// ---- a second Codex ------------------------------------------------------------------

function withOneCodexRunning(fn) {
  answer(1);
  const first = beginSession('codex');
  assert.equal(first.ok, true);
  return Promise.resolve().then(fn).finally(() => first.release());
}

test('in the browser a second Codex without an answer is cancelled, not started', () => withOneCodexRunning(() => {
  const asked = answer(1);
  const r = inBrowser(() => beginSession('codex'));
  assert.equal(r.ok, false);
  assert.deepEqual(asked, []);
  assert.equal(activeCount('codex'), 1);
}));

test('"Start anyway" asked first lets exactly one second Codex start', () => withOneCodexRunning(async () => {
  const asked = answer(1);
  assert.equal(await confirmOverlap('codex'), true);
  const second = inBrowser(() => beginSession('codex'));
  assert.equal(second.ok, true);
  second.release();
  assert.equal(inBrowser(() => beginSession('codex')).ok, false, 'the answer is used once');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Codex is already running$/);
}));

test('an answer that is never used lapses', () => withOneCodexRunning(async () => {
  answer(1);
  const now = Date.now;
  await confirmOverlap('codex');
  Date.now = () => now() + 6 * 1000;
  try {
    assert.equal(inBrowser(() => beginSession('codex')).ok, false);
  } finally {
    Date.now = now;
  }
}));

test('two Codex starts asking at once share one prompt, and both may start', () => withOneCodexRunning(async () => {
  const asked = answer(1);
  assert.deepEqual(await Promise.all([confirmOverlap('codex'), confirmOverlap('codex')]), [true, true]);
  assert.equal(asked.length, 1);
  const a = inBrowser(() => beginSession('codex'));
  const b = inBrowser(() => beginSession('codex'));
  assert.equal(a.ok && b.ok, true);
  a.release(); b.release();
}));

test('with no Codex running, nothing is asked', async () => {
  const asked = answer(0);
  assert.equal(await confirmOverlap('codex'), true);
  assert.deepEqual(asked, []);
});

// ---- prepareAgentStart ------------------------------------------------------------------

test('prepareAgentStart reports a no, so the spawn does not ask again', async () => {
  answer(1);
  assert.equal(await prepareAgentStart('antigravity', worktree()), false, 'trust declined');
  await withOneCodexRunning(async () => {
    answer(0);
    assert.equal(await prepareAgentStart('codex', worktree()), false, 'second Codex declined');
  });
  const asked = answer(0);
  assert.equal(await prepareAgentStart('shell', worktree()), true);
  assert.equal(await prepareAgentStart('claude', worktree()), true);
  assert.deepEqual(asked, []);
});

// ---- spawnClaudeStream: a no from prepareAgentStart ---------------------------------

test('a declined stream start reports cancelled and spawns nothing', () => {
  const { spawnClaudeStream } = require('../../main/state/claude-streaming');
  const sent = [];
  const procMap = new Map();
  const sender = { isDestroyed: () => false, send: (ch, payload) => sent.push([ch, payload]) };
  const asked = answer(0);
  const r = spawnClaudeStream({
    requestId: 'r1', procMap, channelPrefix: 'test-stream', sender, cwd: worktree(), prompt: 'hi',
    provider: 'antigravity', declined: true,
  });
  assert.equal(r, null);
  assert.deepEqual(sent, [['test-stream-done-r1', { cancelled: true }]]);
  assert.equal(procMap.size, 0);
  assert.deepEqual(asked, [], 'no second question');
});
