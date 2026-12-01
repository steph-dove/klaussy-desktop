// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Per-(worktree, agent) consent for agents that gate on a workspace-trust /
// file-access decision (Antigravity's folder trust today). The first time the
// user runs such an agent in a worktree we show a blocking prompt; the choice
// is remembered per (worktree, agent) so we don't ask again.
//
// Agents without a `worktreeConsent` gate in the registry are always allowed
// with no prompt (Claude/Codex/Copilot handle their own permission models).
//
// This is a general framework: a new gated agent only needs to declare
// `worktreeConsent: { prompt, allowLabel }` and read the returned `trust` flag
// in its command builders.

const { app, dialog } = require('electron');
const { loadConfig, saveConfig } = require('./config');
const { getProvider } = require('../state/ai-providers');

// config.agentConsent = { "<worktreePath>": { "<agentId>": "allow" | "deny" } }
function getStored(worktreePath, agentId) {
  const c = loadConfig();
  return (c.agentConsent
    && c.agentConsent[worktreePath]
    && c.agentConsent[worktreePath][agentId]) || null;
}

function setStored(worktreePath, agentId, decision) {
  const c = loadConfig();
  if (!c.agentConsent) c.agentConsent = {};
  if (!c.agentConsent[worktreePath]) c.agentConsent[worktreePath] = {};
  c.agentConsent[worktreePath][agentId] = decision;
  saveConfig(c);
}

function consentDialog(provider, gate, worktreePath) {
  return {
    type: 'question',
    buttons: [gate.allowLabel || 'Allow', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    title: `Allow ${provider.displayName} in this worktree?`,
    message: `Allow ${provider.displayName} in this worktree?`,
    detail: `${gate.prompt}\n\n${worktreePath}`,
  };
}

function gateFor(agentId, worktreePath) {
  const provider = getProvider(agentId);
  const gate = provider && provider.worktreeConsent;
  return gate && worktreePath ? { provider, gate } : null;
}

// Asks without blocking (the only way a browser tab can answer) and shares one prompt per worktree and agent.
// Only a yes is saved, since with no tab the helper answers Cancel itself and that mustn't become a lasting no.
const asking = new Map();
function askWorktreeConsent(agentId, worktreePath) {
  const g = gateFor(agentId, worktreePath);
  if (!g) return Promise.resolve('allow');
  const stored = getStored(worktreePath, agentId);
  if (stored === 'allow' || stored === 'deny') return Promise.resolve(stored);
  const key = worktreePath + '\0' + agentId;
  if (!asking.has(key)) {
    asking.set(key, Promise.resolve()
      .then(() => dialog.showMessageBox(consentDialog(g.provider, g.gate, worktreePath)))
      .then((r) => {
        if (!r || r.response !== 0) return 'deny';
        setStored(worktreePath, agentId, 'allow');
        return 'allow';
      })
      .finally(() => asking.delete(key)));
  }
  return asking.get(key);
}

// Returns { allowed: bool, trust: bool }.
//   - Ungated agent (or no worktree): { allowed: true, trust: false } — no prompt.
//   - Gated agent: prompts once per (worktree, agent); allowed/trust reflect the
//     stored or just-made decision. A blocking dialog keeps this usable from the
//     synchronous spawn paths on the desktop. The browser helper can't block on a
//     tab, so there an unanswered question cancels, unstored: never a silent yes.
function ensureWorktreeConsentSync(agentId, worktreePath) {
  const g = gateFor(agentId, worktreePath);
  if (!g) return { allowed: true, trust: false };

  let decision = getStored(worktreePath, agentId);
  if (decision !== 'allow' && decision !== 'deny') {
    if (app.isWebHelper) return { allowed: false, trust: false };
    const idx = dialog.showMessageBoxSync(consentDialog(g.provider, g.gate, worktreePath));
    decision = idx === 0 ? 'allow' : 'deny';
    setStored(worktreePath, agentId, decision);
  }
  return { allowed: decision === 'allow', trust: decision === 'allow' };
}

module.exports = { ensureWorktreeConsentSync, askWorktreeConsent, getStored, setStored };
