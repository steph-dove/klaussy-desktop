// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// All task-lifecycle IPC: saved sessions, create/checkout/open, list-tasks,
// terminal write/resize, sub-terminals, kill/restart/rename/duplicate,
// notify toggle, dirty-worktree aggregator, transcripts, pop-out, task notes.

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync, execSync } = require('child_process');
const pty = require('node-pty');
const { app, ipcMain, dialog, BrowserWindow } = require('electron');
const { loadConfig, saveConfig, getNemesisProfile, addRecentPath, flushSaveConfig } = require('../util/config');
const nemesis = require('../util/nemesis-client');
const { execFileP } = require('../util/exec');
const { baseRepoForWorktree, sessionSiblingWorktrees, defaultBranchRefusal } = require('../util/git-repo');
const { claudeProjectDir } = require('../util/claude-paths');
const { defaultShell, shellLoginArgs, shellRunCmdArgs } = require('../util/platform');
const {
  instances, spawnInWorktree, findLatestSessionId, snapshotSessionIds, describeInstanceSession, resolveSubSessionId,
  describeRunningTask,
  processSubOutput, clearIdleTimer, convertInstanceToShell,
  sendToTerminalSubscribers, flushTerminalOutput, makeAgentExitHandler, resetMirrorBinding,
} = require('../state/instances');
const { dirUnder, pathUnder } = require('../util/path-gate');
const { stopCIPolling } = require('../state/ci-poll');
const { getMainWindow, hardenWindow } = require('../state/windows');
const { collectWorktreeState } = require('./git');
const { getProvider, isAgentMode, binFor, displayNameFor, RETIRED_AGENTS } = require('../state/ai-providers');
const { resumeModes } = require('../state/retired-agents');
const { depthUnder, isSessionWorktreeDir: isWorktreeDirUnder } = require('../util/session-paths');
const { buildHandoffSeed } = require('../state/session-handoff');
const { sessionNotesEnv, withSessionContext } = require('../state/session-context');
const { noteHandoff } = require('../state/session-activity');
const { stageInitialPrompt, schedulePromptPaste } = require('../util/agent-prompt');
const { ensureWorktreeConsentSync } = require('../util/agent-consent');
const { beginSession } = require('../util/agent-concurrency');
const { prepareAgentStart } = require('../util/agent-start');

// create-task / duplicate-task put worktrees as a sibling of the main repo
// in a `klaus-worktrees/` directory.
function getWorktreeDir(repoPath) {
  return path.join(path.dirname(repoPath), 'klaus-worktrees');
}

// Freshen `branch` from origin before a worktree is created off it, so the new
// worktree starts from the latest remote state instead of whatever was fetched
// last. Non-fatal by design. Returns { warning, info }: warning — failure text
async function freshenBranchFromOrigin(repoPath, branch) {
  // Local-only repo (no origin): nothing to freshen, nothing to report.
  try {
    execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repoPath, stdio: 'pipe' });
  } catch {
    return { warning: null, info: null };
  }

  const firstLine = (err) =>
    ((err && err.stderr ? String(err.stderr) : '') || (err && err.message) || '')
      .trim().split('\n')[0];
  const tipOf = () => {
    try {
      // Fully qualified — a tag named like the branch would otherwise shadow
      // it (rev-parse resolves refs/tags before refs/heads) and make the
      // before/after comparison lie.
      return execFileSync('git', ['rev-parse', '--short', 'refs/heads/' + branch], { cwd: repoPath, stdio: 'pipe' })
        .toString().trim();
    } catch {
      return null;
    }
  };

  const before = tipOf();

  try {
    await execFileP('git', ['fetch', 'origin', branch], { cwd: repoPath, timeout: 30000 });
  } catch (err) {
    // A branch that only exists locally isn't a fetch failure — there is
    // simply no remote counterpart to pull.
    if (/couldn't find remote ref/i.test(String(err && err.stderr || ''))) {
      return { warning: null, info: '"' + branch + '" is local-only (no origin counterpart to pull)' };
    }
    return {
      warning: 'Could not fetch latest "' + branch + '" from origin — continuing with the local copy. (' + firstLine(err) + ')',
      info: null,
    };
  }

  // Update the local branch ref. If it's checked out in the source repo we
  // must go through pull (git refuses ref updates under a checkout); otherwise
  // a fetch refspec fast-forwards it directly (and creates it if missing).
  let head = null;
  try {
    head = execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: repoPath, stdio: 'pipe' })
      .toString().trim();
  } catch { /* detached HEAD */ }

  try {
    if (head === branch) {
      await execFileP('git', ['pull', '--ff-only', 'origin', branch], { cwd: repoPath, timeout: 60000 });
    } else {
      await execFileP('git', ['fetch', 'origin', branch + ':' + branch], { cwd: repoPath, timeout: 30000 });
    }
  } catch (err) {
    return {
      warning: 'Fetched origin, but could not fast-forward local "' + branch + '" — continuing with the local copy. (' + firstLine(err) + ')',
      info: null,
    };
  }

  const after = tipOf();
  let info;
  if (!before && after) info = 'fetched "' + branch + '" from origin (' + after + ')';
  else if (before && after && before !== after) info = 'pulled "' + branch + '" ' + before + ' → ' + after;
  else info = '"' + branch + '" is up to date with origin';
  return { warning: null, info };
}

// A worktree's directory can vanish (manual delete, cleaned tmp, git gc) while
// git still has it registered and its branch still exists. Find the configured
// repo that registers `worktreePath` and the branch it tracks, so a missing
function findRegisteringWorktree(worktreePath) {
  const config = loadConfig();
  const repos = [];
  const seen = new Set();
  for (const p of [...(config.projects || []), ...(config.repoPath ? [{ path: config.repoPath }] : [])]) {
    if (p && p.path && !seen.has(p.path)) { seen.add(p.path); repos.push(p.path); }
  }
  for (const repoPath of repos) {
    let out;
    try {
      out = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: repoPath, stdio: 'pipe' }).toString();
    } catch { continue; }
    let cur = {};
    for (const line of out.split('\n').concat([''])) {
      if (line.startsWith('worktree ')) cur = { path: line.slice(9) };
      else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
      else if (line === '') {
        if (cur.path === worktreePath) return { repoPath, branch: cur.branch || null };
        cur = {};
      }
    }
  }
  return null;
}

// Recreate a worktree that git tracks but that's gone from disk: prune the
// stale registration (which frees the branch), then re-add it at the same path
// from its branch. Returns { ok } or { error } with an actionable message.
function recreateMissingWorktree(repoPath, worktreePath, branch) {
  if (!repoPath || !branch) {
    return { error: 'Worktree directory is missing and its repo/branch could not be determined:\n' + worktreePath };
  }
  try {
    execFileSync('git', ['rev-parse', '--verify', 'refs/heads/' + branch], { cwd: repoPath, stdio: 'pipe' });
  } catch {
    return { error: 'Cannot reopen "' + branch + '": its working directory and branch are both gone.' };
  }
  const recreateRefusal = defaultBranchRefusal(repoPath, branch);
  if (recreateRefusal) return { error: recreateRefusal };
  try { execFileSync('git', ['worktree', 'prune'], { cwd: repoPath, stdio: 'pipe' }); } catch { /* nothing to prune */ }
  try {
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
    execFileSync('git', ['worktree', 'add', worktreePath, branch], { cwd: repoPath, stdio: 'pipe' });
  } catch (err) {
    // Branch already checked out elsewhere, or path still registered — force it.
    try {
      execFileSync('git', ['worktree', 'add', '--force', worktreePath, branch], { cwd: repoPath, stdio: 'pipe' });
    } catch (err2) {
      const msg = (err2.stderr ? err2.stderr.toString() : err2.message).trim().split('\n')[0];
      return { error: 'Failed to recreate worktree for "' + branch + '": ' + msg };
    }
  }
  return { ok: true };
}

// Ensure `worktreePath` exists on disk, recreating it from its branch if git
// still tracks it but the directory is gone. `repoPath`/`branch` are hints from
// the caller; falls back to discovering them from git's worktree registry.
function ensureWorktreeOnDisk(worktreePath, repoPath, branch) {
  if (fs.existsSync(worktreePath)) return { ok: true };
  let repo = repoPath, br = branch;
  if (!repo || !br) {
    const found = findRegisteringWorktree(worktreePath);
    if (found) { repo = repo || found.repoPath; br = br || found.branch; }
  }
  return recreateMissingWorktree(repo, worktreePath, br);
}

// Scan the sessions root for worktrees on disk. saveSessions() only persists
// CURRENTLY-ACTIVE instances and replaces the whole savedSessions array, so a
// session whose terminal was closed (or that existed across a restart) silently
function discoverDiskSessions() {
  const root = path.join(os.homedir(), 'klaussy', 'sessions');
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory()).map((d) => d.name);
  } catch { return out; } // no sessions root yet
  for (const name of names) {
    const sessionDir = path.join(root, name);
    let repos = [];
    try {
      repos = fs.readdirSync(sessionDir, { withFileTypes: true })
        .filter((d) => d.isDirectory()).map((d) => d.name);
    } catch { continue; }
    for (const repo of repos) {
      const worktreePath = path.join(sessionDir, repo);
      // A real worktree has a .git file (linked worktree) or dir. Skip stray dirs.
      if (!fs.existsSync(path.join(worktreePath, '.git'))) continue;
      let branch = name;
      try {
        branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: worktreePath, stdio: 'pipe',
        }).toString().trim() || name;
      } catch { /* detached / not resolvable — keep the session name */ }
      out.push({
        name,
        worktreePath,
        branch,
        repoPath: baseRepoForWorktree(worktreePath) || null,
        sessionId: findLatestSessionId(worktreePath) || null,
        mode: 'claude', // unknown without a save; resume defaults to Claude
        savedAt: null,
        discovered: true,
      });
    }
  }
  return out;
}

ipcMain.handle('list-saved-sessions', () => {
  const config = loadConfig();
  // Backfill repoPath for sessions saved before it was tracked, so the sidebar
  // repo-filter can group them. Best-effort: only resolves if the worktree
  // still exists.
  const saved = (config.savedSessions || []).map(s => ({
    ...s,
    repoPath: s.repoPath || baseRepoForWorktree(s.worktreePath),
  }));
  // Merge in any on-disk session the config doesn't know about (deduped by
  // worktree path — saved entries win, since they carry the exact sessionId).
  const seen = new Set(saved.map((s) => s.worktreePath));
  const disk = discoverDiskSessions().filter((d) => !seen.has(d.worktreePath));
  return saved.concat(disk);
});

// Latest session id for agents that keep sessions where the per-worktree .jsonl
// scan can't see them. null means the caller falls back to resuming latest.
function trackedLatestSession(provider, worktreePath) {
  if (!provider || !worktreePath) return null;
  if (provider.sessionTracking === 'opencode-cli') {
    const bin = binFor(provider.id, loadConfig());
    return require('../state/opencode-sessions').latestSession(bin, worktreePath) || null;
  }
  if (provider.sessionTracking === 'kimi-index') {
    return require('../state/kimi-sessions').latestSession(worktreePath) || null;
  }
  if (provider.sessionTracking === 'copilot-state') {
    return require('../util/copilot-sessions').latestSession(worktreePath) || null;
  }
  return null;
}

// The bell as the session was left. Applied after the spawn, which sets it from
// the global default and the by-name preference; neither knows which of a
// worktree's agents this is.
function applySavedBell(result, notifyWebhook) {
  if (typeof notifyWebhook !== 'boolean' || !result || result.error) return result;
  const inst = result.id != null ? instances.get(result.id) : null;
  if (!inst || !isAgentMode(inst.mode)) return result;
  inst.notifyWebhookEnabled = notifyWebhook;
  if (notifyWebhook) {
    try { require('../util/notification-gateway').ensureStarted(); } catch (err) {
      console.warn('[resume-session] gateway start failed:', err.message);
    }
  }
  return result;
}

// A session that was started as a dev loop stays one for its whole life, so the
// flag rides the saved session and is restored onto the resumed instance.
function applyDevLoop(result, devLoop) {
  if (devLoop !== true || !result || result.error) return result;
  const inst = result.id != null ? instances.get(result.id) : null;
  if (inst) inst.devLoop = true;
  result.devLoop = true;
  return result;
}

ipcMain.handle('mark-dev-loop', (_event, { taskId } = {}) => {
  const inst = instances.get(taskId);
  if (!inst) return { error: 'Instance not found' };
  inst.devLoop = true;
  return { ok: true };
});

ipcMain.handle('resume-session', async (_event, {
  sessionId, name, worktreePath, path: inputPath, branch, mode, originalMode, repoPath, notifyWebhook, devLoop,
} = {}) => {
  const actualWorktreePath = worktreePath || inputPath;
  if (!actualWorktreePath) return { error: 'No worktree path provided' };

  // Opening a session un-hides its worktree: a hidden-but-on-disk worktree is
  // exactly what made it a phantom (undiscoverable yet blocking re-create), so
  // resuming it should clear that state.
  try {
    const cfg = loadConfig();
    if (Array.isArray(cfg.hiddenWorktrees) && cfg.hiddenWorktrees.includes(actualWorktreePath)) {
      cfg.hiddenWorktrees = cfg.hiddenWorktrees.filter((p) => p !== actualWorktreePath);
      saveConfig(cfg);
    }
  } catch { /* best-effort un-hide */ }
  // The worktree directory may have been deleted since the session was saved.
  // Recreate it from its branch so the session stays resumable.
  const ensured = ensureWorktreeOnDisk(actualWorktreePath, repoPath, branch);
  if (ensured.error) return { error: ensured.error };
  const { resumeMode, startedBy } = resumeModes(mode, originalMode);

  // Cross-agent resume: the user picked a different agent than the one that
  // started this session. Native resume can't carry state across agents, so
  // distill the prior session into a handoff brief and seed the new agent with
  // A session started under a retired agent (Gemini CLI) hands off too, which
  // starts its replacement fresh instead of `--continue`-ing some other chat.
  const startedByAgent = isAgentMode(startedBy) || !!RETIRED_AGENTS[startedBy];
  if (isAgentMode(resumeMode) && startedByAgent && resumeMode !== startedBy) {
    let seed = '';
    try {
      seed = await buildHandoffSeed({ worktreePath: actualWorktreePath, originalMode: startedBy, sessionId });
    } catch (err) {
      console.warn('[resume-session] handoff seed failed:', err && err.message);
    }
    if (seed) {
      noteHandoff({ worktreePath: actualWorktreePath, fromMode: startedBy, toMode: resumeMode, brief: seed })
        .catch((err) => console.warn('[resume-session] handoff note failed:', err && err.message));
    }
    if (!(await prepareAgentStart(resumeMode, actualWorktreePath))) return { cancelled: true };
    try {
      return applyDevLoop(applySavedBell(
        spawnInWorktree(name, actualWorktreePath, branch, resumeMode, null, undefined, undefined, seed || undefined),
        notifyWebhook,
      ), devLoop);
    } catch (err) {
      console.error('[resume-session] handoff spawn failed:', err);
      return { error: 'Failed to start terminal: ' + (err && err.message || err) };
    }
  }

  // Same-agent resume. Claude has a persisted exact id; the `sessionTracking`
  // agents resolve their worktree's latest session on demand; everything else
  // resumes its latest via its native flag.
  const provider = getProvider(resumeMode);
  let exactId = provider && provider.supportsExactResume ? sessionId : null;
  if (exactId && provider && provider.sessionTracking === 'opencode-cli') {
    const bin = binFor(provider.id, loadConfig());
    const validIds = require('../state/opencode-sessions').listSessionIds(bin, actualWorktreePath);
    if (!validIds || !validIds.includes(exactId)) exactId = null;
  }
  if (!exactId && provider && provider.supportsExactResume && provider.id === 'claude') {
    exactId = findLatestSessionId(actualWorktreePath);
  }
  if (!exactId) exactId = trackedLatestSession(provider, actualWorktreePath);
  if (!(await prepareAgentStart(resumeMode, actualWorktreePath))) return { cancelled: true };
  try {
    return applyDevLoop(applySavedBell(
      spawnInWorktree(name, actualWorktreePath, branch, resumeMode, exactId, undefined, undefined, undefined, undefined, /* resumeLatest */ !exactId),
      notifyWebhook,
    ), devLoop);
  } catch (err) {
    console.error('[resume-session] spawnInWorktree failed:', err);
    return { error: 'Failed to start terminal: ' + (err && err.message || err) };
  }
});

ipcMain.handle('save-ui-state', (_event, state) => {
  const config = loadConfig();
  config.uiState = state;
  saveConfig(config);
  return { ok: true };
});

ipcMain.handle('get-ui-state', () => {
  const config = loadConfig();
  return config.uiState || null;
});

ipcMain.handle('get-latest-session', (_event, { worktreePath }) => {
  return findLatestSessionId(worktreePath);
});

ipcMain.handle('clear-saved-sessions', () => {
  const config = loadConfig();
  config.savedSessions = [];
  saveConfig(config);
  return { ok: true };
});

// Remove a single saved session by stable identity (worktreePath + sessionId).
// Renderer used to splice-by-index in a closure, which silently deleted the
// wrong row after any prior dismiss shifted the array.
ipcMain.handle('dismiss-saved-session', (_event, { worktreePath, sessionId }) => {
  const config = loadConfig();
  const before = config.savedSessions || [];
  config.savedSessions = before.filter((s) => {
    if (!s || s.worktreePath !== worktreePath) return true;
    // If the dismissed row carries a sessionId, only drop that exact row;
    // otherwise drop every row for the worktree (shell-only saves).
    if (sessionId) return s.sessionId !== sessionId;
    return false;
  });
  saveConfig(config);
  return { ok: true };
});

// Seed an agent's native memory file with multi-repo session context so every
// agent we support (Claude / Codex / Antigravity / Copilot / Cursor ...) starts
// aware of its sibling repos. Each repo in a session shares one branch name and
const SESSION_CTX_START = '<!-- klaussy:session-context (auto-generated; safe to delete) -->';
const SESSION_CTX_END = '<!-- /klaussy:session-context -->';

function seedSessionMemory({ worktreePath, memoryFile, sessionName, branch, thisRepo, siblings }) {
  if (!memoryFile || !siblings || !siblings.length) return;
  const block = [
    SESSION_CTX_START,
    `# Maussian session: ${sessionName}`,
    '',
    `This worktree is one repo in a multi-repo session. Every repo in the session is checked out on the **same branch** (\`${branch}\`), each in its own worktree:`,
    '',
    `- **${thisRepo}** (this worktree): \`${worktreePath}\``,
    ...siblings.map((s) => `- **${s.name}**: \`${s.worktreePath}\``),
    '',
    `If a change belongs to one of the OTHER repos above, make it there — in that repo's existing worktree, on the existing \`${branch}\` branch. Do not create a new branch or worktree for it, and do not make those edits inside this repo.`,
    SESSION_CTX_END,
    '',
  ].join('\n');

  const filePath = path.join(worktreePath, memoryFile);
  try {
    let existing = '';
    try { existing = fs.readFileSync(filePath, 'utf-8'); } catch { /* new file */ }
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(esc(SESSION_CTX_START) + '[\\s\\S]*?' + esc(SESSION_CTX_END) + '\\n?');
    const next = re.test(existing)
      ? existing.replace(re, block)                                  // refresh our block in place
      : (existing ? existing.replace(/\s*$/, '') + '\n\n' + block : block); // append / create
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, next);
  } catch (e) {
    console.warn('[session-memory] failed to seed', memoryFile + ':', e.message);
    return;
  }
  // Keep it out of commits via the worktree's local exclude. (Covers a freshly
  // created untracked file; a pre-existing tracked memory file stays tracked,
  // but the markers keep our block identifiable/removable.)
  try {
    let common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: worktreePath, stdio: 'pipe' }).toString().trim();
    if (!path.isAbsolute(common)) common = path.resolve(worktreePath, common);
    const excludePath = path.join(common, 'info', 'exclude');
    let ex = '';
    try { ex = fs.readFileSync(excludePath, 'utf-8'); } catch { /* no exclude yet */ }
    if (!ex.split('\n').includes(memoryFile)) {
      fs.mkdirSync(path.dirname(excludePath), { recursive: true });
      fs.appendFileSync(excludePath, (ex && !ex.endsWith('\n') ? '\n' : '') + memoryFile + '\n');
    }
  } catch { /* best-effort */ }
}

ipcMain.handle('grant-worktree-permissions', (_event, { worktreePath } = {}) => {
  if (!worktreePath) return { applied: false, reason: 'No worktree path provided' };
  const { applyWorktreePermissions } = require('../util/worktree-permissions');
  return applyWorktreePermissions(worktreePath);
});

ipcMain.handle('create-task', async (_event, { name, repoPath, mode, basePath, envVars, baseBranch: requestedBase, baseBranchFallback, sessionRepos, initialPrompt, grantPermissions }) => {
  // Validate repoPath is a git repo
  try {
    execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoPath, stdio: 'pipe' });
  } catch {
    return { error: 'Active project is not a git repository. Remove and re-add the project to initialize git.' };
  }

  // Preserve the case the user typed: the branch (and session folder) must
  // match the session name's casing, e.g. "FEAT" → branch "FEAT", not "feat".
  const sanitized = name.replace(/[^a-zA-Z0-9_-]/g, '-');
  const branch = sanitized;

  // Default layout: one folder per session holding every repo's worktree —
  // ~/klaussy/sessions/<session>/<repo>. An explicit basePath (legacy /
  // power-user callers) keeps the old sibling convention <repo>-<branch>.
  const repoBasename = path.basename(repoPath);
  const worktreeDir = basePath || path.join(os.homedir(), 'klaussy', 'sessions', sanitized);
  const worktreePath = basePath
    ? path.join(worktreeDir, repoBasename + '-' + sanitized)
    : path.join(worktreeDir, repoBasename);

  if (fs.existsSync(worktreePath)) {
    // The worktree already exists on disk — often a session we created but
    // never persisted to savedSessions (saveSessions only snapshots active
    // instances). Don't dead-end: hand the renderer enough to offer "open the
    let existingBranch = branch;
    try {
      existingBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: worktreePath, stdio: 'pipe',
      }).toString().trim() || branch;
    } catch { /* not a worktree / detached — fall back to the derived name */ }
    return {
      exists: true,
      worktreePath,
      branch: existingBranch,
      name: sanitized,
      repoPath: baseRepoForWorktree(worktreePath) || repoPath,
      sessionId: findLatestSessionId(worktreePath) || null,
    };
  }

  // Resolve the base. Caller can pass an explicit branch (chosen from the
  // dropdown); otherwise fall back to origin/HEAD or the usual defaults.
  let baseBranch = (requestedBase || '').trim();
  let baseFallbackFrom = null;
  if (baseBranch) {
    try {
      execFileSync('git', ['rev-parse', '--verify', baseBranch], { cwd: repoPath, stdio: 'pipe' });
    } catch {
      try {
        execFileSync('git', ['branch', baseBranch, 'origin/' + baseBranch], { cwd: repoPath, stdio: 'pipe' });
      } catch (err) {
        // Multi-repo create passes baseBranchFallback for secondary repos: the
        // base was picked from the primary repo's branch list, so a repo that
        // doesn't have it should branch from its own default instead of failing
        if (!baseBranchFallback) {
          return { error: 'Base branch "' + baseBranch + '" not found locally or on origin.' };
        }
        baseFallbackFrom = baseBranch;
        baseBranch = '';
      }
    }
  }
  if (!baseBranch) {
    try {
      baseBranch = execSync('git symbolic-ref refs/remotes/origin/HEAD --short', {
        cwd: repoPath, stdio: 'pipe',
      }).toString().trim().replace('origin/', '');
    } catch {
      for (const candidate of ['main', 'master', 'develop']) {
        try {
          execFileSync('git', ['rev-parse', '--verify', candidate], { cwd: repoPath, stdio: 'pipe' });
          baseBranch = candidate;
          break;
        } catch {}
      }
      if (!baseBranch) baseBranch = 'main';
    }
  }

  // Freshen the base from origin so the worktree starts from the latest
  // commit. Non-fatal: on failure we keep going with the local state and
  // surface the warning on the result.
  const freshen = await freshenBranchFromOrigin(repoPath, baseBranch);
  const freshenWarning = freshen.warning;
  const fallbackWarning = baseFallbackFrom
    ? 'Base "' + baseFallbackFrom + '" not found in this repo — branched from "' + baseBranch + '" instead.'
    : null;

  // Ensure the chosen location exists — git worktree add creates the leaf dir
  // but not missing parents (e.g. a suggested "<repo>-worktrees" folder).
  try {
    fs.mkdirSync(worktreeDir, { recursive: true });
  } catch (e) {
    return { error: 'Could not create the worktree location ' + worktreeDir + ': ' + e.message };
  }

  // Create the worktree (matching klaussy CLI: git worktree add ../<repo>-<branch> -b <branch>)
  let reusedBranchWarning = null;
  const cleanupSessionDir = () => {
    // We created ~/klaussy/sessions/<session>/ above; don't leave an empty
    // husk behind on failure (it would block / confuse the next attempt).
    if (basePath) return;
    try {
      if (fs.existsSync(worktreeDir) && fs.readdirSync(worktreeDir).length === 0) fs.rmdirSync(worktreeDir);
    } catch {}
  };
  try {
    execFileSync('git', ['worktree', 'add', '-b', branch, worktreePath, baseBranch], {
      cwd: repoPath,
      stdio: 'pipe',
    });
  } catch (err) {
    const msg = err.stderr ? err.stderr.toString() : err.message;
    // Deleting a session keeps its branches, so recreating one with the same
    // name hits "a branch named 'x' already exists". Continue that branch
    // instead of failing — and say so.
    if (/branch named .* already exists/i.test(msg)) {
      const refusal = defaultBranchRefusal(repoPath, branch);
      if (refusal) {
        cleanupSessionDir();
        return { error: refusal };
      }
      try {
        execFileSync('git', ['worktree', 'add', worktreePath, branch], {
          cwd: repoPath,
          stdio: 'pipe',
        });
        reusedBranchWarning = 'Branch "' + branch + '" already existed (kept from a previous session) — continued it instead of branching from "' + baseBranch + '".';
      } catch (err2) {
        cleanupSessionDir();
        return { error: `Failed to create worktree: ${err2.stderr ? err2.stderr.toString() : err2.message}` };
      }
    } else {
      cleanupSessionDir();
      return { error: `Failed to create worktree: ${msg}` };
    }
  }

  // Verify the worktree was created in the correct repo
  try {
    const wtTopLevel = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: worktreePath, stdio: 'pipe'
    }).toString().trim();
    console.log(`Worktree created: ${worktreePath} (repo: ${wtTopLevel}, base: ${baseBranch})`);
  } catch {}

  // Seed the worktree with the base repo's intel artifacts (CLAUDE.md, rules,
  // skills) BEFORE the agent spawns — worktrees only contain committed files,
  // and an agent that boots without CLAUDE.md announces "no CLAUDE.md
  try { require('../state/repo-intel').syncIntelIntoWorktree(worktreePath); } catch (e) {
    console.warn('[repo-intel] pre-spawn sync failed:', e.message);
  }

  // Pre-grant routine dev permissions if requested (prevents Y/N prompt spam)
  if (grantPermissions) {
    try {
      const { applyWorktreePermissions } = require('../util/worktree-permissions');
      applyWorktreePermissions(worktreePath);
    } catch (e) {
      console.warn('[worktree-permissions] pre-spawn grant failed:', e.message);
    }
  }

  // Multi-repo session: make this agent aware of its sibling repos (same branch,
  // their own worktrees) via its native memory file. Sibling worktree paths use
  // the same layout as this one. No-op for single-repo sessions.
  try {
    const siblings = (sessionRepos || [])
      .map((p) => path.basename(p))
      .filter((b, i, arr) => b && b !== repoBasename && arr.indexOf(b) === i)
      .map((b) => ({
        name: b,
        worktreePath: basePath ? path.join(worktreeDir, b + '-' + sanitized) : path.join(worktreeDir, b),
      }));
    if (siblings.length) {
      const prov = getProvider(mode || 'claude');
      seedSessionMemory({
        worktreePath, memoryFile: prov && prov.memoryFile,
        sessionName: sanitized, branch, thisRepo: repoBasename, siblings,
      });
    }
  } catch (e) { console.warn('[session-memory] seed skipped:', e.message); }

  const warning = [fallbackWarning, freshenWarning, reusedBranchWarning].filter(Boolean).join(' ') || null;
  // A freshen warning is non-fatal, so keep the chosen agent instead of
  // downgrading to a shell (which mislabeled agent tabs as "Shell").
  if (!(await prepareAgentStart(mode || 'claude', worktreePath))) return { cancelled: true };
  const result = spawnInWorktree(name, worktreePath, branch, mode || 'claude', null, envVars, undefined, initialPrompt, freshenWarning);
  if (result && !result.error) {
    if (warning) result.warning = warning;
    if (freshen.info) result.freshenInfo = freshen.info;
  }
  return result;
});

// Find the repository a worktree path is REGISTERED to by scanning the
// configured repos' `git worktree list` output. Needed when the worktree's
// directory no longer exists (stale registration): baseRepoForWorktree can't
function findRepoForRegisteredWorktree(wtPath) {
  const config = loadConfig();
  const candidates = new Set();
  for (const p of config.projects || []) {
    if (p && p.path) candidates.add(p.path);
  }
  if (config.repoPath) candidates.add(config.repoPath);
  // Configured "repos" can themselves be linked worktrees — resolve their
  // primaries too so registrations are found at the common git dir.
  for (const c of Array.from(candidates)) {
    const base = baseRepoForWorktree(c);
    if (base) candidates.add(base);
  }
  for (const repo of candidates) {
    try {
      const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
        cwd: repo, stdio: 'pipe', timeout: 10000,
      }).toString();
      if (out.split('\n').indexOf('worktree ' + wtPath) !== -1) {
        return baseRepoForWorktree(repo) || repo;
      }
    } catch { /* repo gone / not git — keep scanning */ }
  }
  return null;
}

// Delete a whole session: remove every worktree (git worktree remove --force,
// with a sessions-root-only rm fallback) and the now-empty session folder, then
// scrub config debris (saved sessions, recents, hidden list) for the deleted
ipcMain.handle('delete-session', async (_event, { worktreePaths }) => {
  if (!Array.isArray(worktreePaths) || !worktreePaths.length) {
    return { error: 'No worktrees given' };
  }
  const sessionsRoot = path.join(os.homedir(), 'klaussy', 'sessions');
  const sessionDepth = (p) => depthUnder(sessionsRoot, p);
  const isSessionWorktreeDir = (p) => isWorktreeDirUnder(sessionsRoot, p);
  const results = [];
  const sessionDirs = new Set();

  for (const wtPath of worktreePaths) {
    if (typeof wtPath !== 'string' || !path.isAbsolute(wtPath)) {
      results.push({ path: String(wtPath), error: 'invalid path' });
      continue;
    }
    // Backstop — the renderer closes terminals first, but never rip a
    // worktree out from under a live PTY.
    const live = Array.from(instances.values()).find((i) => i.worktreePath === wtPath);
    if (live) {
      results.push({ path: wtPath, error: 'a terminal is still open on this worktree' });
      continue;
    }

    // baseRepoForWorktree needs the directory to exist (it runs git there);
    // for stale registrations (dir already deleted) resolve the owning repo
    // from the registrations themselves.
    const repo = baseRepoForWorktree(wtPath) || findRepoForRegisteredWorktree(wtPath);
    // Never delete a repository's primary checkout — it can reach here via
    // stale UI data even though discovery filters it out.
    if (repo && repo === wtPath) {
      results.push({ path: wtPath, error: "this is the repository's main checkout, not a session worktree" });
      continue;
    }
    let removed = false;
    let gitError = null;
    if (repo && repo !== wtPath) {
      try {
        // Double --force: a single one still refuses locked worktrees and
        // worktrees containing submodules. The user has already typed
        // "delete" past an explicit warning at this point.
        await execFileP('git', ['worktree', 'remove', '--force', '--force', wtPath], { cwd: repo, timeout: 30000 });
        removed = true;
      } catch (err) {
        gitError = ((err && err.stderr ? String(err.stderr) : '') || (err && err.message) || '').trim().split('\n')[0];
      }
    }
    if (!removed) {
      // Fallback only for a session worktree folder — never force-delete
      // arbitrary paths.
      if (isSessionWorktreeDir(wtPath)) {
        try {
          fs.rmSync(wtPath, { recursive: true, force: true });
          if (repo && repo !== wtPath) {
            try { await execFileP('git', ['worktree', 'prune'], { cwd: repo, timeout: 15000 }); } catch {}
          }
          removed = true;
        } catch (err2) {
          results.push({ path: wtPath, error: (gitError || '') + ' / rm failed: ' + err2.message });
          continue;
        }
      } else {
        results.push({
          path: wtPath,
          error: gitError
            ? 'git worktree remove failed: ' + gitError
            : 'could not locate the repository this worktree belongs to',
        });
        continue;
      }
    }
    results.push({ path: wtPath, ok: true });
    const parent = path.dirname(path.resolve(wtPath));
    if (sessionDepth(parent) === 1) sessionDirs.add(parent);
  }

  // Remove now-empty session folders (sessions root only).
  for (const dir of sessionDirs) {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch { /* leftover files — leave the folder for the user */ }
  }

  // Scrub config references to the deleted paths.
  const deleted = new Set(results.filter((r) => r.ok).map((r) => r.path));
  if (deleted.size) {
    const config = loadConfig();
    let dirty = false;
    if (Array.isArray(config.savedSessions)) {
      const before = config.savedSessions.length;
      config.savedSessions = config.savedSessions.filter((s) => !s || !deleted.has(s.worktreePath));
      dirty = dirty || config.savedSessions.length !== before;
    }
    if (config.recentPaths && Array.isArray(config.recentPaths.worktrees)) {
      const before = config.recentPaths.worktrees.length;
      config.recentPaths.worktrees = config.recentPaths.worktrees.filter((p) => !deleted.has(p));
      dirty = dirty || config.recentPaths.worktrees.length !== before;
    }
    if (Array.isArray(config.hiddenWorktrees)) {
      const before = config.hiddenWorktrees.length;
      config.hiddenWorktrees = config.hiddenWorktrees.filter((p) => !deleted.has(p));
      dirty = dirty || config.hiddenWorktrees.length !== before;
    }
    if (dirty) saveConfig(config);
  }

  return { results };
});

// Sibling repos in the same session, so an agent planning in one worktree knows
// the work spans the whole session. A session's worktrees live under
// ~/klaussy/sessions/<name>/<repo>; the siblings are the other repo dirs in
ipcMain.handle('get-session-repos', (_event, { worktreePath }) => {
  try {
    if (typeof worktreePath !== 'string') return { session: null, repos: [] };
    // Normalize `\`→`/` so Windows session paths match too (Node fs/path accept
    // forward slashes on Windows, so the derived paths below still work).
    const m = worktreePath.replace(/\\/g, '/').replace(/\/+$/, '').match(/^(.*\/klaussy\/sessions\/([^/]+))\/([^/]+)$/);
    if (!m) return { session: null, repos: [] };
    const sessionDir = m[1];
    const sessionName = m[2];
    const currentRepo = m[3];
    const repos = fs.readdirSync(sessionDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({
        name: e.name,
        path: path.join(sessionDir, e.name),
        isCurrent: e.name === currentRepo,
      }));
    return { session: sessionName, repos };
  } catch (e) {
    return { session: null, repos: [] };
  }
});

// Pre-commit silent-failure review for the diff panel's Commit button. The
// renderer shows findings and the user decides fix-first vs commit-anyway.
ipcMain.handle('precommit-review-run', async (_event, { worktreePath, provider }) => {
  try {
    const { runStagedCheck } = require('../state/precommit-review');
    const result = await runStagedCheck({ worktreePath, provider });
    // A clean app-side review counts for the pre-push skip too: leave the
    // passmark so the commit that follows gets recorded by post-commit.
    if (result && !result.error && !result.skipped && !result.cancelled && !result.findingsCount) {
      try { require('../state/precommit-hook').leaveReviewPassmark(worktreePath); } catch {}
    }
    return result;
  } catch (e) {
    return { error: e.message };
  }
});
ipcMain.handle('precommit-review-cancel', (_event, { worktreePath }) => {
  try {
    const { cancelStagedCheck } = require('../state/precommit-review');
    return { cancelled: cancelStagedCheck(worktreePath) };
  } catch (e) {
    return { error: e.message };
  }
});

// Arm the pre-commit socket server at boot so hooks installed in previous
// runs work in this one (the hook no-ops when the app isn't running).
try {
  require('../state/precommit-hook').startPrecommitServer();
} catch (e) {
  console.warn('[precommit-hook] server start failed:', e.message);
}

// Repository-intelligence block (conventions + import graph) for renderer- side
// prompt builders (Plan / Debug / Review sub-tabs). '' until generated. `agent`
// enables the slim graph-only block for claude in synced worktrees (CLAUDE.md
ipcMain.handle('get-repo-intel', (_event, { worktreePath, agent }) => {
  try {
    const { getRepoIntelBlock } = require('../state/repo-intel');
    return { block: getRepoIntelBlock(worktreePath, agent) || '' };
  } catch (e) {
    console.warn('[get-repo-intel]', e.message);
    return { block: '' };
  }
});

// Backs the renderer's "Upgrade now" toast — forces an immediate tool upgrade
// past the daily gate and returns { version, min, ok } for the toast to report
ipcMain.handle('upgrade-review-tools', async () => {
  try {
    return await require('../state/repo-intel').upgradeReviewToolsNow();
  } catch (e) {
    console.warn('[upgrade-review-tools]', e.message);
    return { version: null, ok: false, error: e.message };
  }
});

// ---- Current model for the sub-tab agent labels -----------------------------
// "Claude Fable 5", not "claude code 2.1.172". Resolution order: the pinned
// per-provider model from Preferences, then (Claude only) the model stamped on

// Last "model" value in a session JSONL written at/after `minTs` (ms epoch),
// scanning backwards in chunks. A shallow tail isn't enough — the file can end
// in a multi-hundred-KB tool result with no assistant line in it. The timestamp
function lastModelInFile(filePath, minTs) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const CHUNK = 256 * 1024;
    const OVERLAP = 4096;
    const MAX_SCAN = 4 * 1024 * 1024;
    let end = size;
    let scanned = 0;
    while (end > 0 && scanned < MAX_SCAN) {
      const len = Math.min(CHUNK, end);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, end - len);
      const lines = buf.toString('utf-8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const m = lines[i].match(/"model"\s*:\s*"([^"]+)"/);
        // Skip "<synthetic>" (error placeholder entries).
        if (!m || !m[1] || m[1].startsWith('<')) continue;
        if (minTs) {
          const t = lines[i].match(/"timestamp"\s*:\s*"([^"]+)"/);
          const ts = t ? Date.parse(t[1]) : NaN;
          // Newest model entry predates this run — nothing current in here.
          if (!Number.isNaN(ts) && ts < minTs) return null;
        }
        return m[1];
      }
      if (len >= end) break;
      end -= (len - OVERLAP);
      scanned += len;
    }
  } catch { /* unreadable — treat as no model */ } finally {
    try { fs.closeSync(fd); } catch {}
  }
  return null;
}

// The model this task's Claude session is on. Prefer the instance's tracked
// session id (exact file); fall back to the newest session in the worktree's
// project dir — but ONLY the newest. Falling back to older sessions reports
function currentClaudeSessionModel(worktreePath, sessionId, spawnedAtMs) {
  try {
    const home = process.env.HOME || os.homedir();
    if (!home || !worktreePath) return null;
    // Same encoding listSessionFiles (state/instances.js) uses — every
    // non-alphanumeric char becomes '-' (see util/claude-paths).
    const projectDir = claudeProjectDir(worktreePath);
    if (sessionId) {
      const exact = path.join(projectDir, sessionId + '.jsonl');
      if (fs.existsSync(exact)) {
        const model = lastModelInFile(exact, spawnedAtMs);
        if (model) return model;
      }
    }
    const files = fs.readdirSync(projectDir)
      // agent-*.jsonl are subagent transcripts — they often run a different
      // model (e.g. a Haiku helper) and would mislabel the tab.
      .filter((f) => f.endsWith('.jsonl') && !f.startsWith('agent-'))
      .map((f) => {
        const p = path.join(projectDir, f);
        return { p, mtime: fs.statSync(p).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    if (!files.length) return null;
    return lastModelInFile(files[0].p, spawnedAtMs);
  } catch { /* no sessions yet / dir missing */
    return null;
  }
}

// The Claude CLI's own configured default model (~/.claude/settings.json,
// "model" key) — what an unpinned spawn actually runs before any session
// evidence exists. Briefly cached; the user can edit settings.json anytime.
let claudeSettingsModelCache = null; // { value, at }
function claudeDefaultModelFromSettings() {
  if (claudeSettingsModelCache && Date.now() - claudeSettingsModelCache.at < 60 * 1000) {
    return claudeSettingsModelCache.value;
  }
  let value = null;
  try {
    const p = path.join(process.env.HOME || os.homedir(), '.claude', 'settings.json');
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (parsed && typeof parsed.model === 'string' && parsed.model) value = parsed.model;
  } catch { /* no settings / no model key */ }
  claudeSettingsModelCache = { value, at: Date.now() };
  return value;
}

// Resolution order: the model the app pinned at spawn (Preferences), then
// session JSONL evidence from THIS run (catches in-session /model switches),
// then the CLI's configured default. Bare null → renderer shows the agent name
ipcMain.handle('agent-current-model', async (_event, { worktreePath, mode, taskId }) => {
  if (!mode || mode === 'shell') return { model: null };
  const config = loadConfig();
  let model = (config.agentModel || {})[mode] || null;
  if (!model && mode === 'claude') {
    const inst = taskId != null ? instances.get(taskId) : null;
    model = currentClaudeSessionModel(
      worktreePath,
      inst ? inst.claudeSessionId : null,
      inst ? inst.spawnTime : null
    ) || claudeDefaultModelFromSettings();
  }
  return { model };
});

// Create worktree from an existing branch
ipcMain.handle('checkout-branch', async (_event, { repoPath, branch, mode, basePath, envVars }) => {
  try {
    execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoPath, stdio: 'pipe' });
  } catch {
    return { error: 'Not a git repository: ' + repoPath };
  }

  // Preserve case so the session folder matches the branch's casing.
  const sanitized = branch.replace(/[^a-zA-Z0-9_-]/g, '-');
  const repoBasename = path.basename(repoPath);
  // Same session-folder layout as create-task: ~/klaussy/sessions/<session>/<repo>.
  const worktreeDir = basePath || path.join(os.homedir(), 'klaussy', 'sessions', sanitized);
  const worktreePath = basePath
    ? path.join(worktreeDir, repoBasename + '-' + sanitized)
    : path.join(worktreeDir, repoBasename);

  if (fs.existsSync(worktreePath)) {
    return { error: 'Worktree directory already exists: ' + worktreePath };
  }

  // Ensure the chosen location exists (git only creates the leaf dir).
  try {
    fs.mkdirSync(worktreeDir, { recursive: true });
  } catch (e) {
    return { error: 'Could not create the worktree location ' + worktreeDir + ': ' + e.message };
  }

  const pickedRefusal = defaultBranchRefusal(repoPath, branch);
  if (pickedRefusal) return { error: pickedRefusal };

  // Freshen the branch from origin before checking it out (non-fatal; also
  // creates the local branch from origin when it doesn't exist yet).
  const freshen = await freshenBranchFromOrigin(repoPath, branch);
  const freshenWarning = freshen.warning;

  try {
    // Check if it's a local branch already
    try {
      execFileSync('git', ['rev-parse', '--verify', branch], { cwd: repoPath, stdio: 'pipe' });
    } catch {
      // If not local, create tracking branch from origin
      execFileSync('git', ['branch', branch, 'origin/' + branch], { cwd: repoPath, stdio: 'pipe' });
    }
    execFileSync('git', ['worktree', 'add', worktreePath, branch], {
      cwd: repoPath, stdio: 'pipe',
    });
  } catch (err) {
    return { error: 'Failed to create worktree: ' + (err.stderr ? err.stderr.toString() : err.message) };
  }

  // Same pre-spawn intel seeding as create-task.
  try { require('../state/repo-intel').syncIntelIntoWorktree(worktreePath); } catch (e) {
    console.warn('[repo-intel] pre-spawn sync failed:', e.message);
  }

  const name = sanitized;
  if (!(await prepareAgentStart(mode || 'claude', worktreePath))) return { cancelled: true };
  const result = spawnInWorktree(name, worktreePath, branch, mode || 'claude', null, envVars);
  if (result && !result.error) {
    if (freshenWarning) result.warning = freshenWarning;
    if (freshen.info) result.freshenInfo = freshen.info;
  }
  return result;
});

// Attach to an existing worktree directory
ipcMain.handle('attach-worktree', async (_event, { worktreePath, mode, repoPath, branch }) => {
  // The directory may have been deleted while git still tracks the worktree.
  // Recreate it from its branch so worktrees in any repo stay openable, rather
  // than failing with a misleading "not a git repository".
  const ensured = ensureWorktreeOnDisk(worktreePath, repoPath, branch);
  if (ensured.error) return { error: ensured.error };

  // Validate it's a git worktree / repo
  try {
    execFileSync('git', ['rev-parse', '--git-dir'], { cwd: worktreePath, stdio: 'pipe' });
  } catch {
    return { error: 'Selected directory is not a git repository or worktree:\n' + worktreePath };
  }

  // Resolve the checked-out branch for display (authoritative over the hint).
  let resolvedBranch = branch || '';
  try {
    resolvedBranch = execSync('git rev-parse --abbrev-ref HEAD', {
      cwd: worktreePath,
      stdio: 'pipe',
    }).toString().trim();
  } catch {}

  const name = path.basename(worktreePath);
  if (!(await prepareAgentStart(mode || 'claude', worktreePath))) return { cancelled: true };
  try {
    return spawnInWorktree(name, worktreePath, resolvedBranch, mode || 'claude');
  } catch (err) {
    console.error('[attach-worktree] spawnInWorktree failed:', err);
    return { error: 'Failed to start terminal: ' + (err && err.message || err) };
  }
});

// Browse for a directory (used by the existing worktree tab). NOTE: we
// intentionally do NOT pass a parent window here. A sheet-attached NSOpenPanel
// serializes the selected URL via NSRemoteViewMarshal, which requires a round-
ipcMain.handle('browse-directory', async (_event, { allowFiles } = {}) => {
  const result = await dialog.showOpenDialog({
    title: allowFiles ? 'Select a folder or file to open' : 'Select existing worktree directory',
    buttonLabel: 'Open',
    properties: allowFiles ? ['openDirectory', 'openFile'] : ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// Open a plain directory (not a git worktree). Git-dependent panels will
// degrade gracefully because `branch` is empty — auto-fetch and CI polling
// explicitly skip instances without a branch.
//
// Picking a single file opens its parent and names the file in `openFile`.
ipcMain.handle('open-folder', async (_event, { folderPath, mode }) => {
  if (!folderPath) {
    const result = await dialog.showOpenDialog({
      title: 'Select a folder or file to open',
      buttonLabel: 'Open',
      properties: ['openDirectory', 'openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    folderPath = result.filePaths[0];
  }
  let stat;
  try {
    stat = fs.statSync(folderPath);
  } catch {
    return { error: 'Folder does not exist: ' + folderPath };
  }
  let openFile = null;
  if (!stat.isDirectory()) {
    if (!stat.isFile()) return { error: 'Not a folder or file: ' + folderPath };
    openFile = folderPath;
    folderPath = path.dirname(folderPath);
  }
  // A non-git folder never lands in config.projects, so this record is the only
  // thing vouching for it to the path gate once its instance is gone.
  let recordError = null;
  try {
    addRecentPath('folders', folderPath);
    await flushSaveConfig();
    const saved = (loadConfig().recentPaths || {}).folders || [];
    if (!saved.includes(folderPath)) recordError = 'the config write did not land';
  } catch (e) {
    recordError = e.message;
  }
  if (recordError) console.warn('[open-folder] could not record folder:', recordError);
  const name = path.basename(folderPath) || 'folder';
  if (!(await prepareAgentStart(mode || 'claude', folderPath))) return { cancelled: true };
  const result = spawnInWorktree(name, folderPath, '', mode || 'claude');
  if (result && !result.error) {
    if (openFile) result.openFile = openFile;
    // Say so rather than leaving the files silently unreadable once the task
    // closes — that is precisely the failure this record exists to prevent.
    if (recordError) {
      result.warning = 'Opened, but this folder could not be saved as a known location ('
        + recordError + '), so its files may stop opening once you close the tab.';
    }
  }
  return result;
});

ipcMain.handle('list-tasks', () => Array.from(instances.values()).map(describeRunningTask));

ipcMain.on('write-terminal', (_event, { id, data, subId }) => {
  const inst = instances.get(id);
  if (!inst) return;
  if (subId !== undefined && subId > 0) {
    const sub = inst.subTerminals.find(s => s.subId === subId);
    if (sub && sub.alive) sub.pty.write(data);
  } else if (inst.alive) {
    inst.pty.write(data);
  }
});

ipcMain.on('resize-terminal', (_event, { id, cols, rows, subId }) => {
  const inst = instances.get(id);
  if (!inst) return;
  if (subId !== undefined && subId > 0) {
    const sub = inst.subTerminals.find(s => s.subId === subId);
    if (sub && sub.alive) { try { sub.pty.resize(cols, rows); } catch {} }
  } else if (inst.alive) {
    try { inst.pty.resize(cols, rows); } catch {}
  }
});

ipcMain.handle('add-sub-terminal', async (_event, { taskId, label, mode, initialPrompt, resumeSessionId, cwd }) => {
  const inst = instances.get(taskId);
  if (!inst) return { error: 'Instance not found' };
  if (isAgentMode(mode) && !(await prepareAgentStart(mode, inst.worktreePath))) return { cancelled: true };
  if (!instances.has(taskId)) return { error: 'Instance not found' };

  // Optional start directory, relative to the worktree.
  let startDir = inst.worktreePath;
  if (cwd) {
    const lexical = path.resolve(inst.worktreePath, cwd);
    if (lexical !== inst.worktreePath && !lexical.startsWith(inst.worktreePath + path.sep)) {
      return { error: 'Folder is not inside this worktree' };
    }
    startDir = dirUnder(inst.worktreePath, cwd);
    if (!startDir) {
      return { error: fs.existsSync(lexical) ? 'Not a folder inside this worktree' : 'Folder no longer exists' };
    }
  }

  const subId = inst.nextSubId++;
  const userShell = defaultShell();

  // An agent mode launches that CLI in a login shell (same recipe as
  // spawnInWorktree in main/state/instances.js). Default is a plain shell.
  let args;
  let session = { release: () => {} };
  let promptFile = null;     // staged-prompt tempfile, removed on exit
  let needsEnter = false;    // codex-style TUIs pre-fill but wait for Enter
  let pasteText = null;      // kimi-style TUIs take no spawn-time prompt at all
  let ptyProc;
  let preSpawnSessions = new Set();
  {
    if (isAgentMode(mode)) {
      const config = loadConfig();
      const provider = getProvider(mode);
      const bin = binFor(provider.id, config);
      // Nemesis8 sub-tab → `nemesis8 interactive` from the picked gateway profile.
      const nemProfile = nemesis.shouldUseNemesis(mode) ? getNemesisProfile(mode) : null;
      const consent = ensureWorktreeConsentSync(provider.id, inst.worktreePath);
      if (!consent.allowed) return { cancelled: true };
      // Token-rotation guard: warn before a second concurrent Codex session.
      session = beginSession(provider.id);
      if (!session.ok) return { cancelled: true };
      const model = nemProfile ? (nemProfile.model || '') : ((config.agentModel || {})[provider.id] || '');
      const sessionDirs = sessionSiblingWorktrees(inst.worktreePath);
      // Deliberately not resumeLatest: that adopts whatever ran last in this
      // worktree, which is another tab as often as this one.
      preSpawnSessions = provider.snapshotSessions ? provider.snapshotSessions(inst.worktreePath) : new Set();
      let agentCmd = provider.buildInteractiveCmd(bin, {
        trust: consent.trust, model, sessionDirs, profile: nemProfile,
        resumeSessionId: resumeSessionId || null,
      });
      // Seed an initial prompt (Plan/Debug/Review) at spawn rather than typing it
      // in after boot — shared staging with the cross-agent session-resume
      // handoff (see util/agent-prompt).
      const seeded = withSessionContext(inst.worktreePath, initialPrompt);
      const staged = stageInitialPrompt(provider, agentCmd, seeded, `${taskId}-${subId}`, userShell);
      agentCmd = staged.agentCmd;
      promptFile = staged.promptFile;
      needsEnter = staged.needsEnter;
      pasteText = staged.pasteText || null;
      args = shellRunCmdArgs(userShell, agentCmd);
    } else {
      args = shellLoginArgs(userShell);
    }

    ptyProc = pty.spawn(userShell, args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd: startDir,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        ...sessionNotesEnv(inst.worktreePath, `${taskId}-${subId}`),
        ...(inst.extraEnv || {}),
      },
    });
  }

  const sub = {
    subId, label: label || displayNameFor(mode || 'shell'), pty: ptyProc, alive: true, mode: mode || 'shell',
    preSpawnSessions,
    sessionId: resumeSessionId || null,
  };
  inst.subTerminals.push(sub);

  // codex pre-fills its positional prompt but waits for an Enter to submit
  // (Claude/Antigravity auto-run theirs). Nudge it once the TUI is up, with a second
  // attempt for a slow boot. Harmless for agents that already submitted.
  if (needsEnter) {
    const sendEnter = () => { if (sub.alive) { try { ptyProc.write('\r'); } catch {} } };
    setTimeout(sendEnter, 3500);
    setTimeout(sendEnter, 8000);
  }

  // Paste-delivery agents (kimi) took no prompt at spawn; no-ops for the rest.
  schedulePromptPaste(ptyProc, pasteText, () => sub.alive);

  ptyProc.onData((data) => {
    sendToTerminalSubscribers(`terminal-data-${taskId}-${subId}`, data);
    // A second agent in the session is still the session talking.
    try { processSubOutput(inst, sub, data); } catch { /* never break the terminal */ }
  });

  ptyProc.onExit(() => {
    sub.alive = false;
    if (sub.turnTimer) { clearTimeout(sub.turnTimer); sub.turnTimer = null; }
    // This tab had its own thread in chat; nothing typed there reaches it now.
    if (sub.mirror) {
      try { require('../util/notification-gateway').forgetTask(sub.mirror.id); } catch { /* non-fatal */ }
      try { require('../state/session-activity').forgetInstance(sub.mirror.id); } catch { /* non-fatal */ }
      try { require('../util/session-transcript').forgetTask(sub.mirror.id); } catch { /* non-fatal */ }
    }
    session.release(); // free the concurrency slot (Codex token-rotation guard)
    if (promptFile) { try { fs.unlinkSync(promptFile); } catch {} }
    sendToTerminalSubscribers(`terminal-exit-${taskId}-${subId}`);
  });

  return { subId, label: sub.label };
});

// One-click gateway setup in a Maussian terminal tab — a real TTY, which the
// interactive `nemesis8 login` needs: spawn a shell, focus it, type the script.
ipcMain.handle('nemesis-setup-local', async (_event, opts = {}) => {
  const { nemesisSetupScript, nemesisRunCmd, setupInputsOk } = require('../util/nemesis-setup');
  // Preferences only holds a masked token, so a profile's saved token is looked
  // up here; a freshly generated one is saved into that profile, and only its
  // mask goes back to the page.
  const sensitive = require('../util/sensitive-prefs');
  const { loadConfig: load, saveConfig: save, getNemesisProfiles } = require('../util/config');
  const profileId = typeof opts.profileId === 'string' ? opts.profileId : '';
  const savedProfile = profileId ? getNemesisProfiles().find((p) => p.id === profileId) : null;
  if (!savedProfile) return { error: 'Save this gateway in Preferences first, then set it up.' };
  let token = sensitive.unmaskToken(String(opts.token || '').trim(), savedProfile.token);
  // A mask that isn't this profile's saved token stands for nothing we have.
  if (sensitive.isMasked(token)) return { error: 'That token isn\u2019t this gateway\u2019s saved one. Generate or paste a new one.' };
  const generated = !token;
  if (generated) token = crypto.randomBytes(24).toString('hex');
  const provider = String(opts.provider || '').trim();
  if (!setupInputsOk(provider, token)) {
    return { error: 'The provider must be a plain name, and the token letters, digits, - or _ (8 or more).' };
  }
  // It downloads and runs nemesis8's install script, so it waits for an OK the
  // page can't give.
  const ok = await require('../util/confirm-sensitive').confirm({
    title: 'Set up a Nemesis8 gateway on this computer?',
    lines: [
      'Installs nemesis8 if it\u2019s missing (curl https://nemesis8.nuts.services/install.sh | sh),',
      'signs in to the sandbox agent and starts the gateway on port 9801.',
      ...(generated ? ['Saves a new gateway token for this profile.'] : []),
    ],
  });
  if (!ok) return { error: 'Not started: it wasn\u2019t allowed.' };
  // Saved before the terminal starts, so the gateway and the profile can't disagree.
  if (generated) {
    const cfg = load();
    const p = (Array.isArray(cfg.nemesisProfiles) ? cfg.nemesisProfiles : []).find((x) => x && x.id === profileId);
    if (!p) return { error: 'Save this gateway in Preferences first, then set it up.' };
    p.token = token;
    save(cfg);
  }

  const { ext, content } = nemesisSetupScript(process.platform, provider, token);
  const scriptPath = path.join(os.tmpdir(), `klaussy-nemesis-setup-${Date.now()}.${ext}`);
  try {
    // The script inlines the gateway token, so keep it owner-only (it's run via
    // `sh "<path>"`, so it needs no +x) and remove it once the shell has read it.
    fs.writeFileSync(scriptPath, content, { mode: 0o600 });
  } catch (err) {
    return { error: 'could not write setup script: ' + err.message };
  }
  setTimeout(() => { fs.unlink(scriptPath, () => {}); }, 30000);

  let task;
  try {
    // Run in a neutral dir (not home — that could itself be a git repo and
    // trip repo-intel/hook install). nemesis8 uses ~/.nemesis8 regardless of cwd.
    task = spawnInWorktree('Nemesis8 setup', os.tmpdir(), '', 'shell');
  } catch (err) {
    return { error: 'could not open a terminal: ' + err.message };
  }
  if (!task || !task.id) return { error: 'could not open a terminal' };

  // Type the run command into the shell. The pty buffers input, so a single
  // write lands whether or not the prompt has painted yet.
  const runCmd = nemesisRunCmd(process.platform, scriptPath);
  const typeCmd = () => {
    const inst = instances.get(task.id);
    if (inst && inst.pty && inst.alive) { try { inst.pty.write(runCmd + '\r'); } catch { /* gone */ } }
  };
  setTimeout(typeCmd, 1000);

  // Hand the new tab to the main window (this IPC may come from Preferences).
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('open-external-task', task); win.focus(); } catch { /* window gone */ }
  }
  return { ok: true, token: sensitive.maskToken(token), taskId: task.id };
});

ipcMain.handle('kill-sub-terminal', (_event, { taskId, subId }) => {
  const inst = instances.get(taskId);
  if (!inst) return { error: 'Instance not found' };
  const idx = inst.subTerminals.findIndex(s => s.subId === subId);
  if (idx === -1) return { error: 'Sub-terminal not found' };
  const sub = inst.subTerminals[idx];
  let reopen = null;
  try {
    const claimed = new Set();
    for (const [, other] of instances) {
      if (other.claudeSessionId) claimed.add(other.claudeSessionId);
      for (const s of (other.subTerminals || [])) if (s && s !== sub && s.sessionId) claimed.add(s.sessionId);
    }
    const sessionId = isAgentMode(sub.mode) ? resolveSubSessionId(inst, sub, claimed) : null;
    reopen = { mode: sub.mode, label: sub.label || null, sessionId };
  } catch { /* reopen just won't be offered */ }
  try { sub.pty.kill(); } catch {}
  inst.subTerminals.splice(idx, 1);
  return { ok: true, reopen };
});

ipcMain.handle('kill-task', (_event, { id }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };

  // Described before the kill: only live sub-agents are recorded.
  let reopen = null;
  const claimed = new Set();
  for (const [otherId, other] of instances) {
    if (otherId === id) continue;
    if (other.claudeSessionId) claimed.add(other.claudeSessionId);
    for (const s of (other.subTerminals || [])) if (s && s.sessionId) claimed.add(s.sessionId);
  }
  try { reopen = describeInstanceSession(inst, claimed); } catch { /* reopen just won't be offered */ }

  // Mark BEFORE kill(): pty.kill is async, and the onExit handler checks this
  // flag to skip the Claude→shell auto-convert branch. Without it, killing a
  // Claude task would spawn an orphan shell with no instances entry — nothing
  inst.killed = true;
  flushTerminalOutput(id);
  clearIdleTimer(inst);
  stopCIPolling(id);
  try { inst.pty.kill(); } catch {}
  // Kill all sub-terminals
  for (const sub of (inst.subTerminals || [])) {
    try { sub.pty.kill(); } catch {}
  }
  inst.alive = false;

  // A kill takes the 'exit' path, which skips the chat teardown 'convert' does.
  // Its thread then outranks reattachThread and answers "no longer running"
  // forever, even once the same session is back.
  try { require('../util/notification-gateway').forgetTask(id); } catch { /* non-fatal */ }
  try { require('../util/session-transcript').forgetTask(id); } catch { /* non-fatal */ }
  try { require('../util/approval-registry').revokeForTask(id); } catch { /* non-fatal */ }
  for (const sub of (inst.subTerminals || [])) {
    if (!sub.mirror) continue;
    try { require('../util/notification-gateway').forgetTask(sub.mirror.id); } catch { /* non-fatal */ }
    try { require('../util/session-transcript').forgetTask(sub.mirror.id); } catch { /* non-fatal */ }
    try { require('../state/session-activity').forgetInstance(sub.mirror.id); } catch { /* non-fatal */ }
  }

  // Never delete worktrees or branches — only kill the process
  instances.delete(id);
  return { ok: true, reopen };
});

// Restart Claude in an existing worktree (after process exit)
// A restart waits on prepareAgentStart with the old agent already killed, so a second
// restart in that gap would spawn twice; and a throw mustn't leave the task mid-restart.
ipcMain.handle('restart-task', async (_event, args) => {
  const inst = instances.get(args && args.id);
  if (!inst) return { error: 'Instance not found' };
  if (inst.restartInFlight) return { error: 'Already restarting' };
  inst.restartInFlight = true;
  try {
    return await restartInstance(inst, args);
  } catch (err) {
    inst.restarting = false;
    console.error('[restart-task]', err);
    return { error: 'Restart failed: ' + ((err && err.message) || err) };
  } finally {
    inst.restartInFlight = false;
  }
});

async function restartInstance(inst, { id, cols, rows }) {
  // Set BEFORE kill(): kill is async, so the old pty can exit before inst.pty is
  // reassigned below; the identity check in makeAgentExitHandler covers after that.
  inst.restarting = true;
  try { inst.pty.kill(); } catch {}

  // Resume as the same agent this task was originally running. For Claude we
  // prefer this instance's tracked session id so multiple terminals on one
  // worktree don't collide on the "latest" .jsonl; other providers resume their
  const userShell = defaultShell();
  const config = loadConfig();
  const restartMode = isAgentMode(inst.originalMode) ? inst.originalMode
    : (isAgentMode(inst.mode) ? inst.mode : 'claude');

  const provider = getProvider(restartMode);
  const bin = binFor(provider.id, config);
  // Nemesis8 restart → `nemesis8 interactive` from the picked gateway profile.
  const nemProfile = nemesis.shouldUseNemesis(restartMode) ? getNemesisProfile(restartMode) : null;
  const model = nemProfile ? (nemProfile.model || '') : ((config.agentModel || {})[provider.id] || '');

  // Hand off the concurrency slot: free the slot the old (just-killed) process
  // held, then re-acquire for the respawn. Releasing first means a plain
  // restart won't warn — it only warns if *another* Codex task is still live,
  if (inst.agentSession) inst.agentSession.release();
  const prepared = await prepareAgentStart(provider.id, inst.worktreePath);
  if (instances.get(id) !== inst) return { error: 'Instance not found' }; // closed while asking
  // The task already ran this agent, so consent is normally already stored
  // (no re-prompt); we just carry the granted trust flag into the respawn.
  // Skipped after a no: an unsaved decline would make it ask a second time.
  const trust = prepared && ensureWorktreeConsentSync(provider.id, inst.worktreePath).trust;
  const session = prepared ? beginSession(provider.id) : { ok: false };
  if (!session.ok) {
    inst.restarting = false;
    inst.agentSession = null;
    convertInstanceToShell(inst);
    return { ok: true, downgradedToShell: true };
  }
  inst.agentSession = session;

  let agentCmd;
  if (provider.supportsExactResume) {
    // Claude tracks its exact id via .jsonl files; the `sessionTracking` agents
    // keep sessions elsewhere and resolve theirs on demand. resumeLatest is the
    // no-id fallback (harmlessly ignored by Claude's buildInteractiveCmd).
    const resumeId = inst.claudeSessionId || (provider.sessionTracking
      ? trackedLatestSession(provider, inst.worktreePath)
      : findLatestSessionId(inst.worktreePath));
    agentCmd = provider.buildInteractiveCmd(bin, { resumeSessionId: resumeId, resumeLatest: !resumeId, trust, model });
    inst.preSpawnSessionIds = provider.sessionTracking
      ? new Set() : snapshotSessionIds(inst.worktreePath);
    inst.claudeSessionId = resumeId || null;
  } else {
    const trackedId = provider.sessionTracking ? trackedLatestSession(provider, inst.worktreePath) : null;
    agentCmd = provider.buildInteractiveCmd(bin, { resumeSessionId: trackedId, resumeLatest: !trackedId, trust, model, profile: nemProfile });
    inst.preSpawnSessionIds = new Set();
    inst.claudeSessionId = null;
  }
  inst.mode = restartMode;
  inst.spawnTime = Date.now();
  resetMirrorBinding(inst);

  const args = shellRunCmdArgs(userShell, agentCmd);
  const ptyProc = pty.spawn(userShell, args, {
    name: 'xterm-256color',
    cols: cols || 120,
    rows: rows || 30,
    cwd: inst.worktreePath,
    env: { ...process.env, TERM: 'xterm-256color', ...sessionNotesEnv(inst.worktreePath, inst.id) },
  });

  inst.pty = ptyProc;
  inst.alive = true;
  flushTerminalOutput(id);
  inst.recentOutput = '';
  inst.notifiedIdle = false;
  // New pty is live; clear the restart guard so this one's natural exit
  // (or future restarts) behave normally.
  inst.restarting = false;

  ptyProc.onData((data) => {
    sendToTerminalSubscribers(`terminal-data-${id}`, data);
  });

  ptyProc.onExit(makeAgentExitHandler(inst, ptyProc, { session }));

  return { ok: true };
}

ipcMain.handle('set-notify-enabled', (_event, { id, enabled, kind }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };
  // Default 'idle' matches the legacy single-flag callers.
  const which = kind === 'ci' ? 'ci' : (kind === 'webhook' ? 'webhook' : 'idle');
  if (which === 'ci') inst.notifyCIEnabled = enabled;
  else if (which === 'webhook') {
    // Arm the gateway here too, so turning the bell on mid-session works even
    // if no agent has spawned since the webhook URL was configured. If it can't
    // start, report that instead of leaving a lit bell that never posts.
    if (enabled) {
      try { require('../util/notification-gateway').ensureStarted(); } catch (e) {
        console.warn('[notification-gateway] start failed:', e.message);
        return { error: 'Could not start the notification gateway: ' + e.message };
      }
    }
    inst.notifyWebhookEnabled = enabled;
    // The screen stops being fed while the bell is off; a later read would quote it frozen.
    if (!enabled) {
      const transcript = require('../util/session-transcript');
      transcript.dropScreen(id);
      for (const sub of (inst.subTerminals || [])) if (sub.mirror) transcript.dropScreen(sub.mirror.id);
    }
  } else inst.notifyEnabled = enabled;
  const config = loadConfig();
  if (!config.notifyPrefs) config.notifyPrefs = {};
  // Migrate legacy boolean entries to the {idle, ci} shape on first write.
  let pref = config.notifyPrefs[inst.name];
  if (typeof pref !== 'object' || pref === null) {
    pref = { idle: pref !== false, ci: true };
  }
  pref[which] = enabled;
  config.notifyPrefs[inst.name] = pref;
  saveConfig(config);
  return { ok: true };
});

ipcMain.handle('get-notify-enabled', (_event, { id }) => {
  const inst = instances.get(id);
  if (!inst) return { idle: true, ci: true, webhook: false };
  return {
    idle: inst.notifyEnabled !== false,
    ci: inst.notifyCIEnabled !== false,
    // Unlike idle/ci this defaults off — it posts outside the app.
    webhook: inst.notifyWebhookEnabled === true,
  };
});

ipcMain.handle('rename-task', (_event, { id, newName }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };
  inst.name = newName;
  return { ok: true };
});

// ---- Duplicate Task (A6) ----

ipcMain.handle('duplicate-task', async (_event, { id }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };

  const config = loadConfig();
  const repoPath = config.repoPath;
  if (!repoPath) return { error: 'No repo configured' };

  const baseName = inst.name + '-copy';
  // Preserve case so the duplicate's branch/folder match the session name.
  const sanitized = baseName.replace(/[^a-zA-Z0-9_-]/g, '-');
  const branch = `task/${sanitized}`;
  const worktreeDir = getWorktreeDir(repoPath);
  const worktreePath = path.join(worktreeDir, sanitized);

  fs.mkdirSync(worktreeDir, { recursive: true });

  // Branch from the same branch as the source
  const sourceBranch = inst.branch || 'main';

  try {
    execFileSync('git', ['worktree', 'add', '-b', branch, worktreePath, sourceBranch], {
      cwd: repoPath,
      stdio: 'pipe',
    });
  } catch (err) {
    return { error: `Failed to create worktree: ${err.message}` };
  }

  const mode = config.defaultProvider || config.defaultMode || 'claude';
  if (!(await prepareAgentStart(mode, worktreePath))) return { cancelled: true };
  return spawnInWorktree(baseName, worktreePath, branch, mode);
});

ipcMain.handle('list-all-dirty-worktrees', async () => {
  return Promise.all(Array.from(instances.values()).map(collectWorktreeState));
});

ipcMain.handle('get-worktree-state', async (_event, { taskId }) => {
  const task = instances.get(taskId);
  if (!task) return null;
  return collectWorktreeState(task);
});

// E2: Export session transcript The dialog-selected path is held main-side in
// `pendingTranscripts` rather than round-tripping through the renderer.
// Previously the renderer could hand any path back to `write-transcript`
const pendingTranscripts = new Map(); // instanceId -> expected file path
ipcMain.handle('export-transcript', async (_event, { id }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };

  const result = await dialog.showSaveDialog({
    title: 'Export Session Transcript',
    defaultPath: path.join(app.getPath('documents'), inst.name + '-transcript.txt'),
    filters: [{ name: 'Text', extensions: ['txt'] }, { name: 'Markdown', extensions: ['md'] }],
  });

  if (result.canceled || !result.filePath) return { canceled: true };

  pendingTranscripts.set(id, result.filePath);
  // The transcript content will arrive from the renderer (xterm buffer)
  // via `write-transcript` below — it MUST pass the same id, not the path.
  return { ok: true };
});

ipcMain.handle('write-transcript', (_event, { id, content }) => {
  const expected = pendingTranscripts.get(id);
  if (!expected) return { error: 'No pending transcript for this task' };
  pendingTranscripts.delete(id);
  try {
    fs.writeFileSync(expected, content, 'utf-8');
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('pop-out-task', (_event, { id }) => {
  const inst = instances.get(id);
  if (!inst) return { error: 'Instance not found' };

  const popout = new BrowserWindow({
    width: 800,
    height: 600,
    title: `Maussian \u2014 ${inst.name}`,
    icon: path.join(__dirname, '..', '..', 'icon.icns'),
    backgroundColor: '#0b0f19',
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  hardenWindow(popout);

  popout.loadFile(path.join(__dirname, '..', '..', 'renderer', 'popout.html'));

  inst.popoutWindows.add(popout);

  popout.webContents.once('did-finish-load', () => {
    popout.webContents.send('popout-init', {
      id: inst.id, name: inst.name,
      worktreePath: inst.worktreePath, branch: inst.branch, mode: inst.mode, alive: inst.alive,
    });
  });

  popout.on('closed', () => {
    inst.popoutWindows.delete(popout);
  });

  return { ok: true };
});

ipcMain.handle('get-task-note', async (_event, { taskName }) => {
  const config = loadConfig();
  return { note: (config.taskNotes && config.taskNotes[taskName]) || '' };
});

ipcMain.handle('set-task-note', async (_event, { taskName, note }) => {
  const config = loadConfig();
  if (!config.taskNotes) config.taskNotes = {};
  config.taskNotes[taskName] = note;
  saveConfig(config);
  return { ok: true };
});

ipcMain.handle('respond-plan-approval', async (_event, { requestId, approved }) => {
  const { respondToPlanApproval } = require('../state/plan-gate');
  return respondToPlanApproval(requestId, approved);
});

module.exports = {};
