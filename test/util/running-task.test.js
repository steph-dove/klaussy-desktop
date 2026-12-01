require('../setup');

const test = require('node:test');
const assert = require('node:assert/strict');
const { describeRunningTask } = require('../../main/state/instances');

// A reloaded browser tab rebuilds its panes from this, so a tab missing here is an agent
// that keeps running with nothing on screen.
test('a running task lists its live tabs, so a reloaded page can reattach them', () => {
  const inst = {
    id: 3, name: 'feat', worktreePath: '/w/feat', branch: 'feat', mode: 'claude', alive: true, repoPath: '/r',
    pty: { kill() {} },
    subTerminals: [
      { subId: 1, label: 'Codex', mode: 'codex', alive: true, pty: {} },
      { subId: 2, label: 'Shell', mode: 'shell', alive: false, pty: {} },
      { subId: 3, label: null, mode: undefined, alive: true, pty: {} },
    ],
  };
  assert.deepEqual(describeRunningTask(inst), {
    id: 3, name: 'feat', worktreePath: '/w/feat', branch: 'feat', mode: 'claude', alive: true, repoPath: '/r',
    subTerminals: [{ subId: 1, label: 'Codex', mode: 'codex' }, { subId: 3, label: null, mode: 'shell' }],
  });
});

test('a task with no tabs lists none', () => {
  assert.deepEqual(describeRunningTask({ id: 1, name: 'a', alive: true }).subTerminals, []);
});
