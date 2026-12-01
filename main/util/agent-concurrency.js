// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Guard against concurrent sessions for agents whose CLI signs in with
// single-use, rotating OAuth refresh tokens (Codex today). When two such
// processes refresh the token at the same moment they rotate it out from under
// each other, and OpenAI invalidates both — `refresh_token_reused` /
// `token_invalidated` — forcing a `codex login` before anything works again.
//
// We track how many sessions each provider has live, and when a provider
// flagged `concurrentAuthUnsafe` already has one running we ask the user before
// starting another. Other agents don't rotate tokens this way, so they
// aren't flagged and never prompt.
//
// Usage:
//   const sess = beginSession(provider.id);
//   if (!sess.ok) return { cancelled: true }; // user declined the overlap
//   ...spawn the process...
//   ptyProc.onExit(() => sess.release());      // release is idempotent
const { app, dialog } = require('electron');
const { getProvider } = require('../state/ai-providers');

const activeCounts = new Map(); // providerId -> number of live sessions

function count(id) {
  return activeCounts.get(id) || 0;
}

function overlapDialog(prov, providerId) {
  const label = prov.displayName || providerId;
  const cmd = prov.defaultBin || providerId;
  return {
    type: 'warning',
    buttons: ['Cancel', 'Start anyway'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: `${label} is already running`,
    message: `A ${label} session is already active.`,
    detail:
      `${label} signs in with single-use tokens, so running two ${label} sessions at once can `
      + `invalidate each other's login — you'd then have to run \`${cmd} login\` again before it works.\n\n`
      + `Other agents don't have this limit. Start this ${label} session anyway?`,
  };
}

// An answer from confirmOverlap, for the beginSession that follows it. Callers spawn right
// after asking, so it lapses fast: a start that failed in between can't wave a later one through.
const GRANT_MS = 5 * 1000;
const grants = new Map(); // providerId -> [expiry]

function takeGrant(providerId) {
  const live = (grants.get(providerId) || []).filter((t) => t > Date.now());
  const ok = live.length > 0;
  if (ok) live.shift();
  grants.set(providerId, live);
  return ok;
}

// Asks now, without blocking, so a browser tab can answer; beginSession then uses the answer.
// Starts asking at once share one prompt, and each gets its own grant from a yes.
// Resolves false if the user declined.
const asking = new Map(); // providerId -> Promise<boolean>
async function confirmOverlap(providerId) {
  const prov = getProvider(providerId);
  if (!prov || !prov.concurrentAuthUnsafe || count(providerId) === 0) return true;
  if (!asking.has(providerId)) {
    asking.set(providerId, Promise.resolve()
      .then(() => dialog.showMessageBox(overlapDialog(prov, providerId)))
      .then((r) => !!r && r.response === 1)
      .finally(() => asking.delete(providerId)));
  }
  const yes = await asking.get(providerId);
  if (yes) grants.set(providerId, (grants.get(providerId) || []).concat(Date.now() + GRANT_MS));
  return yes;
}

// Begin a session for `providerId`. Returns { ok, release }:
//   ok=false  → another session is live and the user chose not to overlap;
//               the caller must abort (don't spawn).
//   release() → call exactly once when the process exits (idempotent / safe to
//               call more than once).
function beginSession(providerId) {
  const noop = () => {};
  const prov = getProvider(providerId);
  if (!prov || !prov.concurrentAuthUnsafe) return { ok: true, release: noop };

  if (count(providerId) > 0 && !takeGrant(providerId)) {
    // The browser helper can't block on a tab: without an answer from confirmOverlap, don't start.
    if (app.isWebHelper) return { ok: false, release: noop };
    if (dialog.showMessageBoxSync(overlapDialog(prov, providerId)) !== 1) return { ok: false, release: noop };
  }

  activeCounts.set(providerId, count(providerId) + 1);
  let released = false;
  return {
    ok: true,
    release() {
      if (released) return;
      released = true;
      activeCounts.set(providerId, Math.max(0, count(providerId) - 1));
    },
  };
}

function activeCount(providerId) {
  return count(providerId);
}

module.exports = { beginSession, confirmOverlap, activeCount };
