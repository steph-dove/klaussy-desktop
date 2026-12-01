// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The questions an agent start may need answered (worktree trust, a second Codex), asked
// without blocking. Await this in an IPC handler before its synchronous spawn: the spawn
// then finds the answers, and in the browser, where a blocking dialog can't reach the tab,
// it's the only way the question gets asked at all.
const { askWorktreeConsent } = require('./agent-consent');
const { confirmOverlap } = require('./agent-concurrency');

// Resolves false when the user said no, so the caller returns { cancelled: true } and the
// spawn's own check doesn't ask the same question again.
async function prepareAgentStart(mode, worktreePath) {
  if (!mode || mode === 'shell') return true;
  if ((await askWorktreeConsent(mode, worktreePath)) === 'deny') return false;
  return confirmOverlap(mode);
}

module.exports = { prepareAgentStart };
