// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Turn a raw `gh` / GraphQL error string into something actionable. These
// failures are almost always environmental (wrong gh account, un-authorized
// SSO org, missing token scope, expired login, transient network) rather than
// bugs, and they only surface on certain repos/machines — so a clear summary
// plus the exact `gh` command to fix it saves a lot of guessing.
const { execFileSync } = require('child_process');
const { execFileP } = require('./exec');

// Best-effort active GitHub CLI account (the common "two accounts, wrong one
// active on this machine" case). Cached briefly so repeated classifications
// don't shell out each time. Never throws.
let _acctCache = { at: 0, value: null };
function activeGhAccount() {
  const now = Date.now();
  if (now - _acctCache.at < 30000) return _acctCache.value;
  let account = null;
  try {
    // `gh auth status` prints to stderr on older versions, stdout on newer.
    const out = execFileSync('gh', ['auth', 'status'], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000,
    }).toString();
    account = parseGhAccount(out);
  } catch (err) {
    const combined = ((err.stdout || '') + (err.stderr || '')).toString();
    account = parseGhAccount(combined);
  }
  _acctCache = { at: now, value: account };
  return account;
}

// Async twin for main-process callers on a hot path; shares the cache above.
let _acctInFlight = null;
function activeGhAccountP() {
  if (Date.now() - _acctCache.at < 30000) return Promise.resolve(_acctCache.value);
  if (_acctInFlight) return _acctInFlight;
  _acctInFlight = execFileP('gh', ['auth', 'status'], { timeout: 5000 })
    .then(({ stdout, stderr }) => parseGhAccount(`${stdout || ''}${stderr || ''}`))
    .catch((err) => parseGhAccount(`${err.stdout || ''}${err.stderr || ''}`))
    .then((account) => {
      _acctCache = { at: Date.now(), value: account };
      return account;
    })
    .finally(() => { _acctInFlight = null; });
  return _acctInFlight;
}

function parseGhAccount(text) {
  if (!text) return null;
  // Newer gh: "Logged in to github.com account steph-dove (keyring)"
  // Older gh: "Logged in to github.com as steph-dove (...)"
  const m = text.match(/Logged in to \S+ (?:account|as) ([A-Za-z0-9-]+)/);
  return m ? m[1] : null;
}

// gh prefers a token in the environment over every account it has stored, so
// while one of these is set, `gh auth switch` cannot change which credential
// is used. Returns the variable name in force, or null.
function envTokenVar() {
  if (process.env.GH_TOKEN) return 'GH_TOKEN';
  if (process.env.GITHUB_TOKEN) return 'GITHUB_TOKEN';
  return null;
}

// A repo outside a fine-grained PAT's allow-list answers with a plain 404, the
// same response GitHub gives for a repo that doesn't exist — which is why the
// account gets blamed for a token's limits.
function isFineGrainedPat(value) {
  return /^github_pat_/.test(String(value == null ? '' : value));
}

// Classify a raw error message. `ctx` may carry { target: 'owner/repo' } for a
// more specific summary. Returns { kind, summary, fix, retryable }.
function classifyGhError(raw, ctx = {}) {
  const msg = String(raw == null ? '' : raw).trim();
  const lower = msg.toLowerCase();
  const target = ctx.target ? ` for ${ctx.target}` : '';
  // An account resolved via activeGhAccountP skips the sync `gh auth status`.
  const acct = 'account' in ctx ? ctx.account : activeGhAccount();
  const acctNote = acct ? ` You're signed in to gh as "${acct}".` : '';

  const has = (re) => re.test(msg) || re.test(lower);

  if (has(/saml enforcement|protected by organization|single sign-on|\bsso\b/i)) {
    return {
      kind: 'sso',
      summary: `This organization requires SSO authorization for your gh token${target}.`,
      fix: 'gh auth refresh -h github.com   # then authorize the org in the browser',
      retryable: false,
    };
  }
  if (has(/required scopes|missing.*scope|requires.*\bscope\b|read:org/i)) {
    return {
      kind: 'scope',
      summary: `Your gh token is missing a scope GitHub needs to read this PR's threads/checks.`,
      fix: 'gh auth refresh -h github.com -s read:org,repo',
      retryable: false,
    };
  }
  // GitHub 5xx. Must be checked BEFORE the auth branch: gh appends its own
  // "To re-authenticate, run: gh auth login" hint to failures it blames on the
  // token, and during a REST outage it blames the token — so that phrase would
  // match the auth branch below and tell the user to re-login over an outage no
  // login can fix. See util/gh-outage.js for the same misdiagnosis at the
  // account level.
  if (has(/http 5\d\d|service unavailable|bad gateway|\bunicorn\b/i)) {
    return {
      kind: 'outage',
      summary: `GitHub's API is returning server errors${target} — this isn't your connection or your login.`,
      fix: 'Nothing to fix on your end — check githubstatus.com. Retry once GitHub recovers.',
      retryable: true,
    };
  }
  if (has(/bad credentials|http 401|not logged in|no github hosts|gh auth login|authentication failed/i)) {
    // A token in the environment overrides gh's accounts, so signing in again
    // changes nothing: name the variable, since it's the one GitHub refused.
    const envVar = envTokenVar();
    if (envVar) {
      return {
        kind: 'auth',
        summary: `GitHub refused the token in $${envVar}${target} (expired or revoked). While it's set, Maussian uses it instead of your gh accounts.`,
        fix: `Unset ${envVar} where Maussian was started, then start it again.`,
        retryable: false,
      };
    }
    return {
      kind: 'auth',
      summary: `gh isn't authenticated (or the token expired).${acctNote}`,
      fix: 'gh auth login',
      retryable: false,
    };
  }
  if (has(/could not resolve to a|http 404|not found|resource not accessible|http 403/i)) {
    const what = ctx.target || 'this repo';
    const envVar = envTokenVar();
    if (envVar) {
      const fine = isFineGrainedPat(process.env[envVar]);
      return {
        kind: 'not-found',
        summary: `GitHub can't see ${what} with the token in $${envVar}.`
          + (fine ? ' That is a fine-grained PAT, which only reaches repositories it was granted.' : '')
          + ` gh uses that token instead of any signed-in account, so switching accounts won't help.`,
        fix: `unset ${envVar}   # gh falls back to the signed-in account\n`
          + (fine
            ? `# or grant ${what} to the token at github.com/settings/personal-access-tokens`
            : `# or reissue the token with access to ${what}`),
        retryable: false,
      };
    }
    return {
      kind: 'not-found',
      summary: `GitHub can't see ${what} for the signed-in account.${acctNote} Likely the wrong gh account is active, or it lacks access.`,
      fix: acct
        ? `gh auth status            # confirm the account\ngh auth switch            # switch to the account with access`
        : 'gh auth login            # sign in with the account that has access',
      retryable: false,
    };
  }
  if (has(/rate limit|secondary rate|abuse detection/i)) {
    return {
      kind: 'rate-limit',
      summary: 'Hit a GitHub API rate limit.',
      fix: 'Wait a minute and refresh.',
      retryable: true,
    };
  }
  if (has(/timeout|etimedout|enotfound|eai_again|getaddrinfo|econnreset|socket hang up|network|http 50\d|\b50[234]\b/i)) {
    return {
      kind: 'network',
      summary: 'Network hiccup talking to the GitHub API.',
      fix: 'Check your connection; this retries automatically.',
      retryable: true,
    };
  }
  return {
    kind: 'unknown',
    summary: msg || 'Unknown error talking to GitHub.',
    fix: 'gh auth status   # check your login, account, and token scopes',
    retryable: false,
  };
}

module.exports = { classifyGhError, activeGhAccount, activeGhAccountP, envTokenVar };
