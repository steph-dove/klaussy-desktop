// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
window.Dialogs = (function () {
  var escHtml = AppUtils.escHtml;
  var escAttr = AppUtils.escAttr;

  function stickyInfo(msg) {
    if (window.toast) window.toast.info(msg, { sticky: true });
  }

  // Write a slash command into the active task's terminal. `run` appends a
  // carriage return to execute immediately. Routes to the active sub-terminal
  // (Shell tab) when one is live, mirroring the drag-drop handler.
  function sendSlashToTerminal(insert, run) {
    var state = window.AppState;
    var id = state && state.activeTaskId;
    if (!insert || id == null) {
      if (window.toast) window.toast.error('Open a terminal first, then insert the command.');
      return false;
    }
    var entry = state.tasks && state.tasks.get(id);
    var subId = entry ? entry.activeSubId : null;
    if (subId != null && entry) {
      var sub = (entry.subTerminals || []).find(function (s) { return s.subId === subId; });
      if (!sub || !sub.alive) subId = null;
    }
    // A trailing space keeps the cursor off the command token (so the CLI's own
    // arg hints show); run-mode submits with \r instead.
    window.klaus.terminal.write(id, insert + (run ? '\r' : ' '), subId);
    return true;
  }

  function showAbout() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';

    var dialog = document.createElement('div');
    dialog.className = 'about-dialog';
    dialog.innerHTML = '<h2>Maussian</h2><div class="about-loading">Loading...</div>';

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.remove();
    });

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    window.klaus.ui.getAboutInfo().then(function (info) {
      // One row per detected AI CLI; falls back to the legacy single-Claude
      // fields if an older main process didn't send the `agents` array.
      var agents = (info.agents && info.agents.length)
        ? info.agents
        : [{ displayName: 'Claude CLI', version: info.claudeVersion }];
      var agentRows = agents.map(function (a) {
        return '<div class="about-row"><span>' + escHtml(a.displayName) + '</span><span>' + escHtml(a.version) + '</span></div>';
      }).join('');
      dialog.innerHTML =
        '<h2>Maussian</h2>' +
        '<p class="about-tagline">Multi-terminal AI coding-agent worktree manager + PR reviewer.</p>' +
        '<div class="about-rows">' +
          '<div class="about-row"><span>Version</span><span>' + escHtml(info.appVersion) + '</span></div>' +
          '<div class="about-row"><span>Electron</span><span>' + escHtml(info.electronVersion) + '</span></div>' +
          '<div class="about-row"><span>Node</span><span>' + escHtml(info.nodeVersion) + '</span></div>' +
          agentRows +
        '</div>' +
        '<div class="about-actions">' +
          '<button class="about-howto" type="button">How to use</button>' +
          '<button class="about-licenses" type="button">Licenses</button>' +
          '<button class="about-discord" type="button">Join Discord</button>' +
          '<button class="about-feedback" type="button">Send feedback</button>' +
          '<button class="about-close" type="button">Close</button>' +
        '</div>';
      dialog.querySelector('.about-close').addEventListener('click', function () { overlay.remove(); });
      dialog.querySelector('.about-howto').addEventListener('click', function () {
        overlay.remove();
        showHowToUse();
      });
      var licBtn = dialog.querySelector('.about-licenses');
      if (licBtn) licBtn.addEventListener('click', function () {
        overlay.remove();
        showLicenses();
      });
      dialog.querySelector('.about-feedback').addEventListener('click', function () {
        overlay.remove();
        openFeedback();
      });
      var discBtn = dialog.querySelector('.about-discord');
      if (discBtn) discBtn.addEventListener('click', function () {
        // Route through gh.openExternal so the invite opens in the user's
        // default browser rather than an Electron webview.
        try { window.klaus.gh.openExternal('https://discord.gg/9bpSdwCx'); } catch {}
      });
    });
  }

  // Open-source attribution shown in About → Licenses: bundled deps, the local
  // Ollama runtime, and the qwen2.5-coder model. Update when adding a shipped/
  // invoked dep — commercial redistribution requires preserving every notice.
  function showLicenses() {
    var entries = [
      { name: 'Electron', license: 'MIT License', copyright: '© GitHub Inc. and Electron contributors', url: 'https://github.com/electron/electron/blob/main/LICENSE' },
      { name: 'Monaco Editor', license: 'MIT License', copyright: '© Microsoft Corporation', url: 'https://github.com/microsoft/monaco-editor/blob/main/LICENSE.md' },
      { name: 'node-pty', license: 'MIT License', copyright: '© Microsoft Corporation', url: 'https://github.com/microsoft/node-pty/blob/main/LICENSE' },
      { name: 'xterm.js', license: 'MIT License', copyright: '© The xterm.js authors', url: 'https://github.com/xtermjs/xterm.js/blob/master/LICENSE' },
      { name: '@xterm addons (fit, search, web-links, webgl)', license: 'MIT License', copyright: '© The xterm.js authors', url: 'https://github.com/xtermjs/xterm.js/blob/master/LICENSE' },
      { name: 'highlight.js', license: 'BSD 3-Clause License', copyright: '© 2006, Ivan Sagalaev', url: 'https://github.com/highlightjs/highlight.js/blob/main/LICENSE' },
      { name: 'vscode-languageserver-protocol, vscode-jsonrpc', license: 'MIT License', copyright: '© Microsoft Corporation', url: 'https://github.com/microsoft/vscode-languageserver-node/blob/main/License.txt' },
      { name: 'Ollama (invoked locally for inline AI)', license: 'MIT License', copyright: '© Ollama Inc.', url: 'https://github.com/ollama/ollama/blob/main/LICENSE' },
      { name: 'Instrument Sans (font)', license: 'SIL Open Font License 1.1', copyright: '© 2022 The Instrument Sans Project Authors', url: 'https://github.com/Instrument/instrument-sans/blob/main/OFL.txt' },
      { name: 'Geist Mono (font)', license: 'SIL Open Font License 1.1', copyright: '© 2024 The Geist Project Authors', url: 'https://github.com/vercel/geist-font/blob/main/OFL.txt' },
      { name: 'Symbols Nerd Font Mono (font)', license: 'MIT License', copyright: '© 2014 Ryan L McIntyre', url: 'https://github.com/ryanoasis/nerd-fonts/blob/master/LICENSE' },
      { name: 'IBM Plex Mono (font)', license: 'SIL Open Font License 1.1', copyright: '© 2017 IBM Corp.', url: 'https://github.com/IBM/plex/blob/master/LICENSE.txt' },
      { name: 'Qwen2.5-Coder-1.5B (model run via Ollama)', license: 'Apache License 2.0', copyright: '© Alibaba Cloud', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B/blob/main/LICENSE' },
    ];

    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.remove();
    });

    var dialog = document.createElement('div');
    dialog.className = 'licenses-dialog';
    dialog.innerHTML =
      '<div class="licenses-head">'
        + '<h2>Open Source Licenses</h2>'
        + '<button class="licenses-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<p class="licenses-preamble">Maussian is built on the following open-source software. Full license texts are available at the linked sources.</p>'
      + '<div class="licenses-list">'
        + entries.map(function (e) {
          return '<div class="license-row">'
            + '<div class="license-row-head">'
              + '<span class="license-name">' + escHtml(e.name) + '</span>'
              + '<span class="license-kind">' + escHtml(e.license) + '</span>'
            + '</div>'
            + '<div class="license-copyright">' + escHtml(e.copyright) + '</div>'
            + '<a class="license-link" href="' + escHtml(e.url) + '" target="_blank" rel="noopener">View full license</a>'
          + '</div>';
        }).join('')
      + '</div>';

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    dialog.querySelector('.licenses-close').addEventListener('click', function () { overlay.remove(); });

    // External links open in the user's default browser (Electron shell),
    // not inside our renderer — same pattern as web-links in the terminal.
    dialog.querySelectorAll('a.license-link').forEach(function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        try { window.klaus.gh.openExternal(a.href); } catch {}
      });
    });
  }

  function showHowToUse() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';

    var dialog = document.createElement('div');
    dialog.className = 'howto-dialog';

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.remove();
    });

    var sections = [
      {
        title: 'Tasks & worktrees',
        body: 'Click + in the sidebar to spawn a new task. Each task gets its own git worktree (sibling of the repo) and its own agent instance. Use the New Worktree modal to either create a new branch (type a name) or continue an existing one (pick from the Branch dropdown). The Existing Worktree tab attaches an agent to a pre-existing worktree directory.',
      },
      {
        title: 'Sidebar at a glance',
        body: 'Each task row shows a status dot, mode (cc/sh), name, dirty-state badge (staged / unstaged / untracked + ahead/behind arrows), and a notes button. The header has Δ (toggle diff), ▦ (cycle layout), ! (filter to only-dirty tasks), PR (review surface), + (new task). Drag rows to reorder; double-click to rename.',
      },
      {
        title: 'Diff panel (Δ)',
        body: 'Per-task git overview. Stage/unstage/discard files or hunks, partial-line staging via per-line checkboxes, commit + push, create-PR, and Explain (highlight code, click the floating Explain button). Switch between unified and split views in the file header. Auto-refreshes as the worktree changes.',
      },
      {
        title: 'Reviewing PRs (PR button)',
        body: 'Pulls in someone else\'s PR for review. The Files tab shows the full diff with inline comment threads + draft review-comment composer (Finish review submits everything in one go). Conversation tab is the full GitHub-style comment feed. Checks tab lists CI runs with a Debug button on failures that has the agent diagnose them. Review tab runs an AI review and breaks the result into per-finding cards (Ignore / Implement / Add to PR). Implement-all bundles open findings into one agent run.',
      },
      {
        title: 'Resuming & cross-agent handoff',
        body: 'Reopen past work from the New Worktree modal’s Existing Session tab — pick a saved session and hit Resume to reattach its worktree(s) and agent. By default it resumes under the agent that started the session; choose a different one (Claude, Codex, Antigravity, Copilot, Cursor, Cline…) and Maussian summarizes the previous transcript into a handoff brief and seeds the new agent with it, so context carries across CLIs. A toast shows while the summary is being compiled — the resume isn’t instant.',
      },
      {
        title: 'MCP servers',
        body: 'Open MCP Servers (View menu or Cmd+K) to connect Model Context Protocol servers — GitHub, Slack, Linear, Notion, Datadog and more — across every agent Maussian drives, not just one. Pick from the built-in catalog or add a custom stdio / HTTP / SSE server, name any env vars it needs (Maussian references the variable, never stores the secret), and tick which agents to add it to (defaults to your default agent; check more to fan out in one add). Each row shows a live connection pill; servers that need sign-in get a Connect button that walks you through the OAuth flow in a terminal. Remove pulls a server from all of its agents at once.',
      },
      {
        title: 'Pop-out & detach',
        body: 'Any task can pop out into its own window via the Pop Out command (Cmd+K → Pop Out). The PR review surface has its own Pop out / Pop back in toggle so you can read a review on a second monitor.',
      },
      {
        title: 'Command palette (Cmd+K)',
        body: 'Fuzzy-search every action: New Task, Toggle Diff Panel, Switch to: <task>, Review Pull Request…, Run Slash Command…, Skills & Commands, Memory (CLAUDE.md), MCP Servers, Plugins, GitHub accounts, Keyboard shortcuts, Theme, Preferences, View Logs, About Maussian. Faster than hunting through menus.',
      },
      {
        title: 'Multi-project',
        body: 'The project switcher (top of the sidebar) lets you swap repos. Add a project with the + next to it. Tasks and PR review state are kept per-project; recently reviewed PRs persist across launches.',
      },
      {
        title: 'Notifications & idle',
        body: 'Maussian raises a desktop notification when an agent finishes responding in a backgrounded task, so you can run several in parallel and get pinged as each one lands. Toggle per-task from the task notes / context menu.',
      },
    ];

    var sectionsHtml = sections.map(function (s) {
      return '<section class="howto-section">'
        + '<h3>' + escHtml(s.title) + '</h3>'
        + '<p>' + escHtml(s.body) + '</p>'
      + '</section>';
    }).join('');

    dialog.innerHTML =
      '<div class="howto-head">'
        + '<h2>How to use Maussian</h2>'
        + '<button class="howto-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="howto-body">' + sectionsHtml + '</div>';

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.howto-close').addEventListener('click', function () { overlay.remove(); });
  }

  function showLog() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';

    var viewer = document.createElement('div');
    viewer.className = 'log-viewer';
    viewer.innerHTML =
      '<div class="log-viewer-header">'
        + '<h3>Main Process Logs</h3>'
        + '<div class="log-viewer-actions">'
          + '<button class="log-viewer-copy" type="button" title="Copy all log lines to clipboard">Copy</button>'
          + '<button class="log-viewer-close" type="button" title="Close" aria-label="Close log">&times;</button>'
        + '</div>'
      + '</div>'
      + '<div class="log-viewer-content">Loading...</div>';

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) overlay.remove();
    });

    overlay.appendChild(viewer);
    document.body.appendChild(overlay);

    viewer.querySelector('.log-viewer-close').addEventListener('click', function () { overlay.remove(); });

    var rawLogText = '';
    var copyBtn = viewer.querySelector('.log-viewer-copy');
    copyBtn.addEventListener('click', function () {
      if (!rawLogText) return;
      AppUtils.copyText(copyBtn, rawLogText, 900);
    });

    window.klaus.ui.getLogs().then(function (logs) {
      var content = viewer.querySelector('.log-viewer-content');
      if (!logs || logs.length === 0) {
        content.textContent = 'No logs yet.';
        copyBtn.disabled = true;
        return;
      }
      // Plain-text version goes to the clipboard so users can paste it
      // straight into a bug report without HTML markup.
      rawLogText = logs.map(function (e) {
        return '[' + (e.time || '') + '] ' + (e.level || 'info').toUpperCase() + ' ' + (e.msg || '');
      }).join('\n');
      content.innerHTML = logs.map(function (entry) {
        var cls = entry.level === 'error' ? 'log-error' : entry.level === 'warn' ? 'log-warn' : 'log-info';
        return '<div class="log-entry ' + cls + '"><span class="log-time">' + escHtml(entry.time.substring(11, 19)) + '</span><span class="log-level">' + escHtml(entry.level) + '</span><span class="log-msg">' + escHtml(entry.msg) + '</span></div>';
      }).join('');
      content.scrollTop = content.scrollHeight;
    });
  }

  // One-time card for installs upgraded from Klaussy. Main decides whether it
  // shows; reconnect lists the Azure DevOps orgs whose token needs entering again.
  // Resolves when the card closes (or right away when there's nothing to show).
  function showRenameNotice() {
    var get = window.klaus.ui.getRenameNotice;
    if (!get) return Promise.resolve();
    return Promise.resolve(get()).catch(function () { return null; }).then(function (notice) {
      if (!notice) return;
      return new Promise(function (resolve) {
        var reconnect = notice.reconnect || [];
        var overlay = document.createElement('div');
        overlay.className = 'palette-overlay';
        var dialog = document.createElement('div');
        dialog.className = 'deps-dialog rename-card';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-labelledby', 'rename-title');

        var azureBlock = '';
        if (reconnect.length) {
          var buttons = reconnect.map(function (r, i) {
            var label = reconnect.length > 1
              ? 'Reconnect ' + (r.collectionPath || r.host || r.collectionUrl)
              : 'Reconnect Azure DevOps';
            return '<button type="button" class="deps-action rename-reconnect" data-i="' + i + '">' + escHtml(label) + '</button>';
          }).join('');
          azureBlock =
            '<div class="rename-azure">'
              + '<p>Your Azure DevOps token needs entering again. Saved tokens are tied to the app\'s name, and that changed.</p>'
              + '<div class="rename-azure-buttons">' + buttons + '</div>'
            + '</div>';
        }

        dialog.innerHTML =
          '<div class="deps-head">'
            + '<h2 id="rename-title">Hey! Klaussy is now Maussian</h2>'
            + '<button class="deps-close" type="button" title="Close" aria-label="Close">&times;</button>'
          + '</div>'
          + '<div class="rename-body">'
            + '<span class="mouse-glow mouse-glow-soft rename-logo-wrap" aria-hidden="true"><img class="rename-logo" src="mouse.png" alt="" aria-hidden="true"></span>'
            + '<div>'
              + '<p>Same app, new name. Your settings, sessions and PR checkouts came with you.</p>'
              + '<ul>'
                + '<li>The review tools now install as <code>mauss</code>, and Maussian swaps out <code>klaussy-agents</code> for you. The <code>klaussy</code> command still works.</li>'
                + '<li>Docs and downloads live at <button type="button" class="az-link rename-site">maussian.ai</button>.</li>'
              + '</ul>'
              + azureBlock
            + '</div>'
          + '</div>'
          + '<div class="deps-actions">'
            + '<button class="deps-action rename-ok" type="button">Got it</button>'
          + '</div>';

        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        function close() {
          if (!overlay.isConnected) return;
          overlay.remove();
          resolve();
        }
        overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
        dialog.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
        dialog.querySelector('.deps-close').addEventListener('click', close);
        dialog.querySelector('.rename-ok').addEventListener('click', close);
        dialog.querySelector('.rename-site').addEventListener('click', function () {
          Promise.resolve(window.klaus.gh.openExternal('https://maussian.ai')).catch(function () {});
        });
        dialog.querySelectorAll('.rename-reconnect').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var r = reconnect[Number(btn.dataset.i)];
            showAzureLogin({
              collectionUrl: r.collectionUrl,
              onSuccess: function () {
                var done = document.createElement('span');
                done.className = 'rename-done';
                done.textContent = reconnect.length > 1
                  ? 'Reconnected ' + (r.collectionPath || r.host || r.collectionUrl)
                  : 'Azure DevOps reconnected';
                btn.replaceWith(done);
              },
            });
          });
        });
        var first = dialog.querySelector('.rename-reconnect') || dialog.querySelector('.rename-ok');
        first.focus();
      });
    });
  }

  // First-run / on-demand setup dialog. Probes gh + claude, shows only when
  // something is missing/unauthed. Has a Re-check button so the user can fix in
  // another terminal and verify without restarting.
  async function checkAndPromptDeps(opts) {
    var force = opts && opts.force;
    // A redraw while installing passes the check it just ran.
    var deps = (opts && opts.deps) || await window.klaus.gh.checkDependencies();
    var ghBad = !deps.gh.installed || !deps.gh.authed;
    // Agent list: prefer the multi-agent `agents` array; fall back to the
    // legacy single-Claude shape for older main processes.
    var agentList = (deps.agents && deps.agents.length)
      ? deps.agents
      : [{ id: 'claude', name: 'Claude Code CLI (claude)', installed: deps.claude.installed, version: deps.claude.version, path: deps.claude.path, isDefault: true }];
    // The setup gate is "at least one agent installed" — any of Claude / Codex /
    // Antigravity / Copilot counts. We auto-prompt only when gh is bad or NO agent is
    // installed, so a Codex-only user is never nagged about a missing Claude.
    var anyAgentInstalled = agentList.some(function (a) { return a.installed; });
    var noAgent = !anyAgentInstalled;
    var git = deps.git;
    var gitBad = !git.installed;
    if (!ghBad && !noAgent && !gitBad && !force) return; // all good, stay quiet

    var existing = document.getElementById('deps-overlay');
    // A redraw (Re-check, or an install landing) keeps Optional open or shut as it was.
    var wasOptional = existing && existing.querySelector('.deps-optional');
    var optionalOpen = wasOptional ? wasOptional.open : !!force;
    // ...and the agents and extras ticked in it.
    // Keyed by kind too: the Ollama agent and the Ollama extra share a value.
    var tickKey = function (el) { return (el.classList.contains('deps-extra-check') ? 'extra:' : 'agent:') + el.value; };
    var ticked = null;
    if (existing && existing.querySelector('.deps-agent-check, .deps-extra-check')) {
      ticked = {};
      existing.querySelectorAll('.deps-agent-check, .deps-extra-check').forEach(function (el) { ticked[tickKey(el)] = el.checked; });
    }
    if (existing) existing.remove();

    var overlay = document.createElement('div');
    overlay.id = 'deps-overlay';
    overlay.className = 'palette-overlay';

    var dialog = document.createElement('div');
    dialog.className = 'deps-dialog';

    var gitRow = depRow({
      name: deps.platform === 'darwin' ? 'Git (Xcode Command Line Tools)' : 'Git',
      ok: git.installed,
      missing: !git.installed,
      version: git.version,
      problem: git.devToolsMissing
        ? 'Not installed. This Mac needs Apple’s Command Line Tools, which include git. The install takes about 5–15 minutes.'
        : (!git.installed ? 'Not installed. Maussian needs git for worktrees, diffs and commits.' : null),
      fixes: (!git.installed && git.installCommand) ? [git.installCommand] : [],
      action: git.devToolsMissing ? { label: 'Install Command Line Tools', kind: 'dev-tools-install' } : null,
    });

    var ghRow = depRow({
      name: 'GitHub CLI (gh)',
      ok: deps.gh.installed && deps.gh.authed,
      missing: !deps.gh.installed,
      version: deps.gh.version,
      problem: !deps.gh.installed ? 'Not installed.'
              : !deps.gh.authed ? 'Installed, but not authenticated.'
              : null,
      fixes: (deps.gh.installed && !deps.gh.authed) ? ['gh auth login'] : [],
      // Missing gh is handled by the global Install requirements button, not a per-row one.
      actions: (deps.gh.installed && !deps.gh.authed) ? [
        { label: 'Sign in to GitHub', kind: 'gh-signin' },
        { label: 'Sign in from Terminal', kind: 'gh-signin-terminal', secondary: true },
      ] : null,
    });

    var glabRow = deps.glab ? depRow({
      name: 'GitLab CLI (glab)',
      ok: deps.glab.installed && deps.glab.authed,
      missing: !deps.glab.installed,
      version: deps.glab.version,
      problem: !deps.glab.installed ? 'Optional — not installed.'
              : !deps.glab.authed ? 'Installed, but not authenticated.'
              : null,
      fixes: !deps.glab.installed
        ? [(deps.platform === 'darwin' ? 'brew install glab' : deps.platform === 'win32' ? 'winget install GitLab.glab' : 'sudo apt install glab')]
        : (!deps.glab.authed ? ['glab auth login'] : []),
    }) : '';

    var bitbucketRow = deps.bitbucket ? depRow({
      name: 'Bitbucket (API / App Password)',
      ok: deps.bitbucket.authed,
      missing: false,
      version: null,
      problem: !deps.bitbucket.authed ? 'Optional — no account connected.' : null,
      fixes: !deps.bitbucket.authed ? ['Set $BITBUCKET_TOKEN or connect an App Password in Git Accounts'] : [],
      action: !deps.bitbucket.authed ? {
        label: 'Connect Bitbucket',
        kind: 'bb-connect',
      } : null,
    }) : '';

    var azureActive = deps.azure ? (deps.azure.accounts || []).filter(function (a) { return a.active && !a.needsReentry; })[0] : null;
    var azureRow = deps.azure ? depRow({
      name: 'Azure DevOps (personal access token)',
      ok: deps.azure.authed,
      missing: false,
      version: azureActive ? azureActive.user + ' \u00b7 ' + azureCollectionName(azureActive) : (deps.azure.envPat ? 'AZURE_DEVOPS_EXT_PAT' : null),
      problem: !deps.azure.authed ? 'Optional — no account connected. Connect a token here, or set AZURE_DEVOPS_EXT_PAT.' : null,
      fixes: [],
      action: !deps.azure.authed ? {
        label: 'Connect Azure DevOps',
        kind: 'az-connect',
      } : null,
    }) : '';

    // One row per agent. The required Claude CLI is covered by the bundled
    // "Install requirements" button; optional agents get a copyable
    // `npm install -g …` command inline.
    // Once one agent works, the agents that aren't installed are extras.
    var optionalAgentHtml = [];
    var agentRows = agentList.map(function (a) {
      // Installed but a verified auth probe says not signed in → warn + show
      // the login command. authed===null means "unknown" (no probe) — stay quiet.
      var notSignedIn = a.installed && a.authed === false;
      // With no agent installed, every row is an actionable "pick one" option;
      // once at least one is installed, the rest are just optional extras.
      var problem = !a.installed
        ? (noAgent
            ? 'Not installed (looking for: ' + (a.path || a.id) + ').'
            : 'Optional — not installed (looking for: ' + (a.path || a.id) + ').')
        : (notSignedIn ? 'Installed, but not signed in.' : null);
      var fixes = [];
      if (!a.installed && a.installCommand) fixes.push(a.installCommand); // every agent shows its install command
      if (notSignedIn && a.loginCommand) fixes.push(a.loginCommand);
      // Sign in from a terminal: when it's known to be signed out, or when
      // it's the only agent (a first setup), where nothing can tell either way.
      // Main decides (gh.js signInOffer): 'needed' when it's signed out,
      // 'suggested' when it's the only agent and nothing can tell.
      var offerSignIn = a.signIn === 'needed' || a.signIn === 'suggested';
      var row = depRow({
        name: a.name,
        ok: a.installed && a.authed !== false,
        missing: !a.installed,
        version: a.version,
        problem: problem || (offerSignIn ? 'Sign in once before your first task, if you haven’t.' : null),
        fixes: fixes,
        actions: offerSignIn ? [{
          label: 'Sign in from Terminal', kind: 'agent-login', agent: a.id,
          ariaLabel: 'Sign in to ' + a.name + ' from Terminal', secondary: a.signIn !== 'needed',
        }] : null,
      });
      if (!a.installed && !noAgent) { optionalAgentHtml.push(row); return ''; }
      return row;
    }).join('');
    // What Maussian needs comes first; the integrations and extra agents fold
    // away, so a first run isn't a wall of rows. Open when asked for by hand.
    // glab installed but signed out is in use and broken, so it stays in view.
    var glabInUse = !!(deps.glab && deps.glab.installed && !deps.glab.authed);
    if (glabInUse) { agentRows = glabRow + agentRows; glabRow = ''; }
    var optionalRows = glabRow + bitbucketRow + azureRow + optionalAgentHtml.join('');
    var optionalCount = [glabRow, bitbucketRow, azureRow].filter(Boolean).length + optionalAgentHtml.length;
    var optionalSection = optionalCount
      ? '<details class="deps-optional"' + (optionalOpen ? ' open' : '') + '>'
        + '<summary>Optional: other Git hosts and agents (' + optionalCount + ')</summary>'
        + '<div class="deps-optional-rows">' + optionalRows + '</div>'
      + '</details>'
      : '';

    // A missing REQUIRED CLI → offer one-click install of the essentials
    // bundle. Optional agents are installed via their own copyable command.
    var anyMissing = !deps.gh.installed || noAgent || gitBad;
    var platformLabel = deps.platform === 'darwin' ? 'macOS'
      : deps.platform === 'win32' ? 'Windows'
      : deps.platform === 'linux' ? 'Linux'
      : 'this system';
    // Spell out exactly what gets installed and why before a 2 GB download. The
    // main-process script is idempotent (installed pieces skipped); this is the
    // full set so the user can audit it once.
    var defaultAgent = agentList.filter(function (a) { return a.isDefault; })[0] || agentList[0] || {};
    var requirements = [
      { name: deps.platform === 'darwin' ? 'Xcode Command Line Tools' : 'Git', why: deps.platform === 'darwin' ? 'Apple’s developer tools, including git. Only installed if missing.' : 'Worktrees, diffs and commits.' },
      { name: 'Node.js + npm',     why: 'Runtime for the agent CLIs and other npm-installed tools.' },
      { name: 'GitHub CLI (gh)',   why: 'GitHub PR review, CI status, and auth.' },
      { name: 'Anything you tick under “Also install”', why: 'Off unless you ask for it.' },
    ];
    var installableAgents = agentList.filter(function (a) { return !a.installed && a.installCommand; });
    if (installableAgents.length) {
      requirements.push({ name: 'The agents you tick below', why: 'Only those are installed. You can add more later from the rows above.' });
    }
    var agentPicker = installableAgents.length
      ? '<fieldset class="deps-agent-picker">'
        + '<legend>' + (noAgent ? 'Agents to install' : 'More agents to install (optional)') + '</legend>'
        + installableAgents.map(function (a) {
          var checked = noAgent && a.id === defaultAgent.id;
          return '<label class="deps-agent-option">'
            + '<input type="checkbox" class="deps-agent-check" value="' + escHtml(a.id) + '"' + (checked ? ' checked' : '') + ' />'
            + '<span>' + escHtml(a.name) + '</span>'
          + '</label>';
        }).join('')
      + '</fieldset>'
      : '';
    // Not needed to start, so off by default: a first install is the essentials.
    var extrasOptions = [
      { id: 'ollama', label: 'Tab autocomplete, run on your machine (Ollama, about 2 GB)' },
    ];
    if (!(deps.glab && deps.glab.installed)) extrasOptions.push({ id: 'glab', label: 'GitLab CLI (glab): for GitLab repos' });
    var extrasPicker = '<fieldset class="deps-agent-picker deps-extras-picker">'
      + '<legend>Also install (optional)</legend>'
      + extrasOptions.map(function (x) {
        return '<label class="deps-agent-option">'
          + '<input type="checkbox" class="deps-extra-check" value="' + escHtml(x.id) + '" />'
          + '<span>' + escHtml(x.label) + '</span>'
        + '</label>';
      }).join('')
    + '</fieldset>';
    var requirementList = requirements.map(function (r) {
      return '<li><strong>' + escHtml(r.name) + '</strong> — ' + escHtml(r.why) + '</li>';
    }).join('');
    var installSection = anyMissing
      ? '<div class="deps-install-section">'
        + '<details class="deps-install-details">'
          + '<summary>What gets installed?</summary>'
          + '<ul class="deps-install-list">' + requirementList + '</ul>'
        + '</details>'
        + agentPicker
        + extrasPicker
        + '<button class="deps-install-btn" type="button">Install requirements</button>'
        + '<p class="deps-install-hint">Opens your ' + escHtml(platformLabel) + ' terminal and installs what’s missing. This dialog updates by itself as things land. Then sign in to GitHub and the agents you picked.</p>'
      + '</div>'
      : '';

    var allOkBanner = (!ghBad && !noAgent && !gitBad)
      ? '<div class="deps-all-ok">All dependencies look good.</div>'
      : '';

    dialog.innerHTML =
      '<div class="deps-head">'
        + '<h2>Setup check</h2>'
        + '<button class="deps-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<p class="deps-intro">Maussian uses these CLIs under the hood. Missing ones cause downstream errors that look cryptic — fix them here first.</p>'
      + allOkBanner
      + '<div class="deps-rows">' + gitRow + ghRow + agentRows + optionalSection + '</div>'
      + installSection
      + '<div class="deps-actions">'
        + '<button class="deps-recheck" type="button">Re-check</button>'
        + '<button class="deps-skip" type="button">Continue anyway</button>'
      + '</div>';

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    if (ticked) {
      dialog.querySelectorAll('.deps-agent-check, .deps-extra-check').forEach(function (el) {
        if (Object.prototype.hasOwnProperty.call(ticked, tickKey(el))) el.checked = ticked[tickKey(el)];
      });
    }

    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    dialog.querySelector('.deps-close').addEventListener('click', function () { overlay.remove(); });
    dialog.querySelector('.deps-skip').addEventListener('click', function () { overlay.remove(); });
    var recheckBtn = dialog.querySelector('.deps-recheck');
    recheckBtn.addEventListener('click', function () {
      if (recheckBtn.getAttribute('aria-busy') === 'true') return;
      recheckBtn.setAttribute('aria-disabled', 'true');
      recheckBtn.setAttribute('aria-busy', 'true');
      recheckBtn.textContent = 'Checking…';
      // The rebuilt dialog replaces this one and puts focus back on its Re-check.
      checkAndPromptDeps({ force: true, fromRecheck: true }).catch(function (err) {
        recheckBtn.removeAttribute('aria-disabled');
        recheckBtn.removeAttribute('aria-busy');
        recheckBtn.textContent = 'Re-check';
        A11y.announce('Re-check failed: ' + ((err && err.message) || err), 'assertive');
      });
    });
    dialog.querySelectorAll('.deps-copy').forEach(function (btn) {
      btn.addEventListener('click', function () {
        AppUtils.copyText(btn, btn.dataset.copy || '', 900);
      });
    });
    var ghSigninBtn = dialog.querySelector('[data-action="gh-signin"]');
    if (ghSigninBtn) {
      ghSigninBtn.addEventListener('click', function () {
        showGhLogin({
          onSuccess: function () {
            overlay.remove();
            checkAndPromptDeps({ force: true });
          },
        });
      });
    }
    var devToolsBtn = dialog.querySelector('[data-action="dev-tools-install"]');
    if (devToolsBtn) {
      devToolsBtn.addEventListener('click', async function () {
        devToolsBtn.disabled = true;
        var r = await window.klaus.gh.installDevTools();
        if (r && r.error) {
          devToolsBtn.disabled = false;
          if (window.toast && window.toast.error) window.toast.error('Could not start the installer: ' + r.error);
          return;
        }
        devToolsBtn.textContent = 'Installer opened';
        stickyInfo(r && r.alreadyInstalled
          ? 'Command Line Tools are already installed. Click Re-check.'
          : 'Finish the macOS Command Line Tools dialog, then click Re-check.');
      });
    }
    var ghTerminalBtn = dialog.querySelector('[data-action="gh-signin-terminal"]');
    if (ghTerminalBtn) {
      ghTerminalBtn.addEventListener('click', function () { openGhLoginTerminal(); });
    }
    dialog.querySelectorAll('[data-action="agent-login"]').forEach(function (btn) {
      // Never left disabled: focus stays on it, and if that terminal is
      // closed before signing in, opening another is one click.
      var busy = false;
      btn.addEventListener('click', async function () {
        if (busy) return;
        busy = true;
        btn.setAttribute('aria-busy', 'true');
        var result;
        try {
          result = await window.klaus.gh.agentLoginInTerminal(btn.dataset.agent);
        } catch (e) {
          result = { error: (e && e.message) || String(e) };
        }
        busy = false;
        btn.removeAttribute('aria-busy');
        if (result && result.error) {
          if (window.toast && window.toast.error) window.toast.error('Couldn’t open a terminal: ' + result.error);
          return;
        }
        btn.textContent = 'Opened in Terminal. Open again';
        A11y.announce('Opened a terminal to sign in.');
        // Agents that can say whether they're signed in update the row by themselves.
        watchInstall(deps);
      });
    });

    var bbConnectBtn = dialog.querySelector('[data-action="bb-connect"]');
    if (bbConnectBtn) {
      bbConnectBtn.addEventListener('click', function () {
        showBitbucketLogin({
          onSuccess: function () {
            overlay.remove();
            checkAndPromptDeps({ force: true });
          },
        });
      });
    }
    var azConnectBtn = dialog.querySelector('[data-action="az-connect"]');
    if (azConnectBtn) {
      azConnectBtn.addEventListener('click', function () {
        showAzureLogin({
          onSuccess: function () {
            overlay.remove();
            checkAndPromptDeps({ force: true });
          },
        });
      });
    }
    var installBtn = dialog.querySelector('.deps-install-btn');
    if (installBtn) {
      installBtn.addEventListener('click', async function () {
        var agentIds = Array.prototype.map.call(
          dialog.querySelectorAll('.deps-agent-check:checked'),
          function (el) { return el.value; }
        );
        if (noAgent && !agentIds.length) {
          A11y.announce('Pick at least one agent to install.', 'assertive');
          if (window.toast && window.toast.error) window.toast.error('Pick at least one agent to install.');
          return;
        }
        var orig = installBtn.textContent;
        installBtn.disabled = true;
        installBtn.textContent = 'Opening terminal…';
        try {
        var extras = {};
        dialog.querySelectorAll('.deps-extra-check:checked').forEach(function (el) { extras[el.value] = true; });
        var result = await window.klaus.gh.installRequirements(agentIds, extras);
        } catch (e) {
          result = { error: (e && e.message) || String(e) };
        }
        installBtn.disabled = false;
        if (result && result.error) {
          installBtn.textContent = orig;
          if (window.toast && window.toast.error) {
            window.toast.error('Could not start installer: ' + result.error);
          }
          return;
        }
        // The install runs in an external terminal, so watch for what it
        // installs instead. The button stays usable: if that terminal closes
        // or fails, running it again is one click.
        installBtn.textContent = 'Installer opened in Terminal. Run it again';
        A11y.announce('The installer opened in your terminal. This dialog updates as things install.');
        watchInstall(deps);
      });
    }
    if (opts && opts.fromRecheck) {
      recheckBtn.focus();
      var missing = [];
      if (gitBad) missing.push(git.devToolsMissing ? 'Xcode Command Line Tools (git)' : 'git');
      if (ghBad) missing.push(deps.gh.installed ? 'GitHub CLI sign-in' : 'GitHub CLI (gh)');
      if (noAgent) missing.push('an AI agent CLI');
      A11y.announce(missing.length
        ? missing.length + ' missing: ' + missing.join(', ')
        : 'All required dependencies found');
    }
  }

  // What the full check found, as one string, to tell when it changes.
  function depsSignature(d) {
    var agents = (d.agents || []).map(function (a) { return a.id + ':' + !!a.installed + ':' + a.authed; }).join(',');
    return [!!(d.git && d.git.installed), !!(d.gh && d.gh.installed), !!(d.gh && d.gh.authed),
      !!(d.glab && d.glab.installed), !!(d.glab && d.glab.authed), agents].join('|');
  }

  // While an install (or a sign-in) runs in a terminal: every 4 s look for new
  // binaries on disk, which runs nothing, and run the full check, which spawns
  // a probe per tool, only when that changes or every 30 s (sign-ins don't put
  // anything on disk). Redraw only when the full check's answer changed. Stops
  // after 30 minutes, or once no Setup Check is open; one watcher at a time.
  var installWatch = null;
  var QUICK_MS = 4000;
  var FULL_MS = 30000;
  var FALLBACK_MS = 15000;
  // A helper older than this page (browser mode) can lack a channel: the bridge
  // says so up front (window.__maussianHelper), or the call is refused.
  function isMissingChannel(e) {
    return !!e && (e.code === 'MAUSSIAN_HELPER_OUTDATED' || /No handler registered/.test(String(e.message || e)));
  }
  function watchInstall(deps) {
    clearInterval(installWatch);
    var quickMissing = !!(window.__maussianHelper && !window.__maussianHelper.has('check-dependencies-quick'));
    var started = Date.now();
    var lastFull = Date.now();
    var lastSig = depsSignature(deps);
    var lastQuick = null;
    var busy = false;
    installWatch = setInterval(async function () {
      if (!document.getElementById('deps-overlay') || Date.now() - started > 30 * 60 * 1000) {
        clearInterval(installWatch);
        installWatch = null;
        return;
      }
      if (busy) return;
      busy = true;
      try {
        var moved;
        if (quickMissing) {
          // An older helper without the quick probe: the full check, less often.
          moved = Date.now() - lastFull >= FALLBACK_MS;
        } else {
          var quick = null;
          try {
            quick = JSON.stringify(await window.klaus.gh.checkDependenciesQuick());
          } catch (e) {
            if (!isMissingChannel(e)) throw e;
            quickMissing = true;
          }
          // The first look runs the full check too, so nothing that landed
          // before it (a fast install) waits for the 30 s one.
          moved = quickMissing || lastQuick === null || quick !== lastQuick;
          lastQuick = quick;
        }
        if (!moved && Date.now() - lastFull < (quickMissing ? FALLBACK_MS : FULL_MS)) return;
        lastFull = Date.now();
        var full = await window.klaus.gh.checkDependencies();
        var sig = depsSignature(full);
        if (sig === lastSig) return;
        lastSig = sig;
        await checkAndPromptDeps({ force: true, fromRecheck: true, deps: full });
      } catch (e) {
        console.error('[deps] re-check while installing failed', e);
      } finally {
        busy = false;
      }
    }, QUICK_MS);
  }

  function depRow(d) {
    var iconCls = d.ok ? 'ok' : d.missing ? 'missing' : 'warn';
    var icon = d.ok ? '\u2713' : d.missing ? '\u2717' : '!';
    var fixes = (d.fixes || []).map(function (cmd) {
      return '<div class="deps-fix">'
        + '<code>' + escHtml(cmd) + '</code>'
        + '<button class="deps-copy" type="button" data-copy="' + escHtml(cmd) + '" aria-label="Copy ' + escHtml(cmd) + '">Copy</button>'
      + '</div>';
    }).join('');
    var actions = d.actions || (d.action ? [d.action] : []);
    var actionBtn = actions.map(function (a) {
      return '<button class="deps-action' + (a.secondary ? ' deps-action-secondary' : '') + '" type="button" data-action="' + escHtml(a.kind) + '"'
        + (a.agent ? ' data-agent="' + escHtml(a.agent) + '"' : '')
        + (a.ariaLabel ? ' aria-label="' + escHtml(a.ariaLabel) + '"' : '') + '>' + escHtml(a.label) + '</button>';
    }).join('');
    return '<div class="deps-row deps-row-' + iconCls + '">'
      + '<div class="deps-row-head">'
        + '<span class="deps-icon ' + iconCls + '" aria-hidden="true">' + icon + '</span>'
        + '<span class="sr-only">' + (d.ok ? 'OK: ' : d.missing ? 'Missing: ' : 'Needs attention: ') + '</span>'
        + '<span class="deps-name">' + escHtml(d.name) + '</span>'
        + (d.version ? '<span class="deps-version">' + escHtml(d.version) + '</span>' : '')
      + '</div>'
      + (d.problem ? '<div class="deps-problem">' + escHtml(d.problem) + '</div>' : '')
      + (fixes ? '<div class="deps-fixes">' + fixes + '</div>' : '')
      + (actionBtn ? '<div class="deps-action-row">' + actionBtn + '</div>' : '')
    + '</div>';
  }

  // Open a pre-filled GitHub issue with version info baked in. Saves the
  // user from chasing version + environment when filing a bug; saves us from
  // asking for it later.
  function openFeedback() {
    window.klaus.ui.getAboutInfo().then(function (info) {
      var lines = [
        '**Product**: Maussian Desktop',
        '**Maussian**: ' + (info.appVersion || ''),
        '**OS**: ' + (info.os || ''),
        '**Electron**: ' + (info.electronVersion || ''),
        '**Node**: ' + (info.nodeVersion || ''),
        '**Claude CLI**: ' + (info.claudeVersion || 'not detected'),
        '',
        '### What happened?',
        '<!-- a few sentences describing the bug or feedback -->',
        '',
        '### What did you expect?',
        '<!-- expected behavior -->',
        '',
        '### Steps to reproduce',
        '1.',
        '2.',
        '3.',
        '',
        '### Logs',
        '<!-- Cmd+K → View Logs → Copy and paste here -->',
      ];
      // One public issues home for every klaussy product (Desktop, review App and Action, CLI).
      var url = 'https://github.com/steph-dove/klaussy-desktop-feedback/issues/new'
        + '?labels=feedback'
        + '&title=' + encodeURIComponent('[feedback] ')
        + '&body=' + encodeURIComponent(lines.join('\n'));
      window.klaus.gh.openExternal(url);
    });
  }

  // Browse Claude skills + slash commands installed on the user's machine (user
  // + every klaussy project). Click a row to preview in-app; "Open in editor"
  // kicks out to the user's default editor.
  function showSkills() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';

    var dialog = document.createElement('div');
    dialog.className = 'skills-dialog';
    dialog.innerHTML =
      '<div class="skills-head">'
        + '<h2>Skills &amp; Commands</h2>'
        + '<div class="skills-head-actions">'
          + '<button class="skills-new" type="button" title="Create a new skill or slash command">+ New</button>'
          + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
        + '</div>'
      + '</div>'
      + '<div class="skills-search-row">'
        + '<input type="text" class="skills-search" placeholder="Search skills &amp; commands\u2026" aria-label="Search skills and commands" autocomplete="off" spellcheck="false" />'
      + '</div>'
      + '<div class="skills-body">'
        + '<div class="skills-list-pane"><div class="skills-loading">Reading ~/.claude\u2026</div></div>'
        + '<div class="skills-preview-pane"><div class="skills-preview-empty">Select a skill or command on the left to preview.</div></div>'
      + '</div>';

    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.skills-close').addEventListener('click', function () { overlay.remove(); });

    var listPane = dialog.querySelector('.skills-list-pane');
    var previewPane = dialog.querySelector('.skills-preview-pane');
    var searchInput = dialog.querySelector('.skills-search');
    var lastResult = null; // cache so search filters without re-reading disk

    function matchesQuery(s, q) {
      if (!q) return true;
      return ((s.name || '') + ' ' + (s.description || '') + ' ' + (s.source || ''))
        .toLowerCase().indexOf(q) !== -1;
    }

    searchInput.addEventListener('input', function () { if (lastResult) renderList(lastResult); });

    function refreshAndSelect(targetPath) {
      window.klaus.skills.listSkills().then(function (r) { renderList(r, targetPath); });
    }

    dialog.querySelector('.skills-new').addEventListener('click', function () {
      openCreateForm(previewPane, function (created) {
        if (created && created.path) refreshAndSelect(created.path);
      });
    });

    function renderList(result, autoSelectPath) {
      if (result) lastResult = result;
      var rawSkills = (result && result.skills) || [];
      var rawCommands = (result && result.commands) || [];
      if (rawSkills.length === 0 && rawCommands.length === 0) {
        listPane.innerHTML =
          '<div class="skills-empty">'
            + '<p>No skills or slash commands yet.</p>'
            + '<p class="skills-empty-hint">Click <strong>+ New</strong> above to create one, or drop files into ~/.claude/skills/ or ~/.claude/commands/ and reopen.</p>'
          + '</div>';
        return;
      }
      var q = (searchInput.value || '').trim().toLowerCase();
      var skills = rawSkills.filter(function (s) { return matchesQuery(s, q); });
      var commands = rawCommands.filter(function (s) { return matchesQuery(s, q); });
      if (skills.length === 0 && commands.length === 0) {
        listPane.innerHTML = '<div class="skills-empty"><p>No skills or commands match “' + escHtml(q) + '”.</p></div>';
        return;
      }
      var html = '';
      if (skills.length > 0) {
        html += '<div class="skills-section-head">Skills <span class="skills-section-count">' + skills.length + '</span></div>';
        html += '<div class="skills-list">' + skills.map(renderSkillRow).join('') + '</div>';
      }
      if (commands.length > 0) {
        html += '<div class="skills-section-head">Slash commands <span class="skills-section-count">' + commands.length + '</span></div>';
        html += '<div class="skills-list">' + commands.map(renderSkillRow).join('') + '</div>';
      }
      listPane.innerHTML = html;
      listPane.querySelectorAll('.skills-row').forEach(function (row) {
        row.addEventListener('click', function () {
          listPane.querySelectorAll('.skills-row').forEach(function (r) { r.classList.remove('selected'); });
          row.classList.add('selected');
          loadSkillPreview(previewPane, row.dataset.path, row.dataset.name, row.dataset.insert);
        });
      });
      wireSelectableRows(listPane);
      // Selection priority: an explicit autoSelectPath (e.g. just-created
      // file) → otherwise first row.
      var target = autoSelectPath
        ? listPane.querySelector('.skills-row[data-path="' + cssEscape(autoSelectPath) + '"]')
        : listPane.querySelector('.skills-row');
      if (target) target.click();
    }

    window.klaus.skills.listSkills().then(function (result) { renderList(result); });
  }

  // Helper for selector-safe path attribute lookup. Path may contain dots,
  // slashes, etc. — escape the few that break attribute selectors.
  function cssEscape(s) {
    return String(s).replace(/(["\\])/g, '\\$1');
  }

  // Drops the row highlight when the form or empty pane replaces a preview.
  function clearSkillSelection(pane) {
    var dialog = pane.closest('.skills-dialog');
    if (!dialog) return;
    dialog.querySelectorAll('.skills-row.selected, .skills-row[aria-current]').forEach(function (r) {
      r.classList.remove('selected');
      r.removeAttribute('aria-current');
    });
  }

  // Inline create-form rendered into the preview pane. Lets the user pick
  // type (skill / command), scope (user or any klaussy project), and a
  // name; on success refreshes the list and opens the new file for editing.
  function openCreateForm(pane, onCreated) {
    Promise.all([
      window.klaus.repo.listProjects(),
    ]).then(function (results) {
      var projects = results[0] || [];
      var scopeOpts = '<option value="user">User (~/.claude)</option>';
      projects.forEach(function (p) {
        scopeOpts += '<option value="' + cssEscape(p.path) + '">' + escHtml(p.name) + ' (project)</option>';
      });
      pane.innerHTML =
        '<div class="skills-preview-head">'
          + '<div class="skills-preview-title">New skill or command</div>'
        + '</div>'
        + '<div class="skills-create-form">'
          + '<div class="skills-create-row">'
            + '<span>Type</span>'
            + '<div class="skills-create-toggle">'
              + '<button type="button" data-type="skill" class="active">Skill</button>'
              + '<button type="button" data-type="command">Slash command</button>'
            + '</div>'
          + '</div>'
          + '<label class="skills-create-row">'
            + '<span>Scope</span>'
            + '<select class="skills-create-scope">' + scopeOpts + '</select>'
          + '</label>'
          + '<label class="skills-create-row">'
            + '<span>Name</span>'
            + '<input type="text" class="skills-create-name" placeholder="my-skill" autocomplete="off" spellcheck="false" />'
          + '</label>'
          + '<div class="skills-create-hint">Letters, numbers, dashes, underscores.</div>'
          + '<div class="skills-create-error" role="alert" hidden></div>'
          + '<div class="skills-create-actions">'
            + '<button type="button" class="skills-create-cancel">Cancel</button>'
            + '<button type="button" class="skills-create-go">Create</button>'
          + '</div>'
        + '</div>';
      clearSkillSelection(pane);

      var typeBtns = pane.querySelectorAll('.skills-create-toggle button');
      A11y.radios(pane.querySelector('.skills-create-toggle'), { itemSelector: 'button', label: 'Type' });
      var nameInput = pane.querySelector('.skills-create-name');
      var scopeSel = pane.querySelector('.skills-create-scope');
      var goBtn = pane.querySelector('.skills-create-go');
      var cancelBtn = pane.querySelector('.skills-create-cancel');
      var errEl = pane.querySelector('.skills-create-error');
      var selectedType = 'skill';

      typeBtns.forEach(function (b) {
        b.addEventListener('click', function () {
          typeBtns.forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          selectedType = b.dataset.type;
        });
      });

      cancelBtn.addEventListener('click', function () {
        pane.innerHTML = '<div class="skills-preview-empty">Select a skill or command on the left to preview.</div>';
        clearSkillSelection(pane);
      });

      async function submit() {
        var name = nameInput.value.trim();
        if (!name) { errEl.hidden = false; errEl.textContent = 'Name is required.'; return; }
        goBtn.disabled = true;
        goBtn.textContent = 'Creating\u2026';
        errEl.hidden = true;
        var r = await window.klaus.skills.createFile({ type: selectedType, scope: scopeSel.value, name: name });
        if (r && r.error) {
          errEl.hidden = false;
          errEl.textContent = r.error;
          goBtn.disabled = false;
          goBtn.textContent = 'Create';
          return;
        }
        if (typeof onCreated === 'function') onCreated(r);
      }
      goBtn.addEventListener('click', submit);
      nameInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        if (e.key === 'Escape') { e.preventDefault(); cancelBtn.click(); }
      });
      setTimeout(function () { nameInput.focus(); }, 50);
    });
  }

  function loadSkillPreview(pane, filePath, name, insert) {
    pane.innerHTML = '<div class="skills-preview-loading">Loading\u2026</div>';
    window.klaus.skills.readFile(filePath).then(function (result) {
      if (result && result.error) {
        pane.innerHTML = '<div class="skills-preview-empty">Failed to read: ' + escHtml(result.error) + '</div>';
        return;
      }
      var original = (result && result.content) || '';
      // Slash invocation buttons only make sense when we know the command/skill
      // string to type into the terminal.
      var slashBtns = insert
        ? '<button class="skills-preview-insert" type="button" title="Insert ' + escHtml(insert) + ' into the active terminal">Insert</button>'
          + '<button class="skills-preview-run" type="button" title="Run ' + escHtml(insert) + ' in the active terminal">Run</button>'
        : '';
      var title = name || filePath.split('/').pop();
      pane.innerHTML =
        '<div class="skills-preview-head">'
          + '<div class="skills-preview-title">' + escHtml(title) + '<span class="skills-preview-dirty" hidden>\u00b7 unsaved</span></div>'
          + '<div class="skills-preview-actions">'
            + slashBtns
            + '<button class="skills-preview-copy" type="button" title="Copy file contents">Copy</button>'
            + '<button class="skills-preview-save" type="button" title="Save (\u2318S)" disabled>Save</button>'
          + '</div>'
        + '</div>'
        + '<div class="skills-preview-path">' + escHtml(filePath) + '</div>'
        + '<textarea class="skills-preview-editor" spellcheck="false" aria-label="Edit ' + escAttr(title) + '"></textarea>';

      var ta = pane.querySelector('.skills-preview-editor');
      var saveBtn = pane.querySelector('.skills-preview-save');
      var dirtyMark = pane.querySelector('.skills-preview-dirty');
      var copyBtn = pane.querySelector('.skills-preview-copy');
      var insertBtn = pane.querySelector('.skills-preview-insert');
      var runBtn = pane.querySelector('.skills-preview-run');
      ta.value = original;

      if (insertBtn) {
        insertBtn.addEventListener('click', function () {
          if (sendSlashToTerminal(insert, false) && window.toast) window.toast.success('Inserted ' + insert);
        });
      }
      if (runBtn) {
        runBtn.addEventListener('click', function () {
          sendSlashToTerminal(insert, true);
        });
      }

      function setDirty(d) {
        saveBtn.disabled = !d;
        dirtyMark.hidden = !d;
      }

      ta.addEventListener('input', function () { setDirty(ta.value !== original); });
      ta.addEventListener('keydown', function (e) {
        if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveBtn.click(); }
      });

      async function save() {
        if (saveBtn.disabled) return;
        saveBtn.disabled = true;
        var origText = saveBtn.textContent;
        saveBtn.textContent = 'Saving\u2026';
        var r = await window.klaus.skills.writeFile(filePath, ta.value);
        if (r && r.error) {
          window.toast.error('Save failed: ' + r.error);
          saveBtn.disabled = false;
          saveBtn.textContent = origText;
          return;
        }
        original = ta.value;
        saveBtn.textContent = 'Saved';
        dirtyMark.hidden = true;
        setTimeout(function () {
          saveBtn.textContent = 'Save';
          // Stay disabled until next edit.
        }, 900);
      }
      saveBtn.addEventListener('click', save);

      copyBtn.addEventListener('click', function () {
        AppUtils.copyText(copyBtn, ta.value, 900);
      });
    });
  }

  // Skills and Memory rows are pick-one lists, so the picked row is marked current.
  function wireSelectableRows(pane) {
    pane.querySelectorAll('.skills-section-head').forEach(function (h) {
      h.setAttribute('role', 'heading');
      h.setAttribute('aria-level', '3');
    });
    pane.querySelectorAll('.skills-row:not(.mcp-row)').forEach(function (row) {
      A11y.makeButton(row);
      row.addEventListener('click', function () {
        pane.querySelectorAll('.skills-row[aria-current]').forEach(function (r) { r.removeAttribute('aria-current'); });
        row.setAttribute('aria-current', 'true');
      });
    });
    if (!pane.dataset.arrowNav) {
      pane.dataset.arrowNav = '1';
      A11y.arrowNav(pane, '.skills-row[role="button"]');
    }
  }

  function renderSkillRow(s) {
    var sourceCls = s.kind === 'user' ? 'skills-source-user'
      : s.kind === 'plugin' ? 'skills-source-plugin'
      : 'skills-source-project';
    return '<div class="skills-row" data-path="' + escHtml(s.path) + '" data-name="' + escHtml(s.name) + '"'
      + ' data-insert="' + escHtml(s.insert || '') + '" data-kind="' + escHtml(s.kind || '') + '"'
      + ' title="' + escHtml(s.path) + '">'
      + '<div class="skills-row-main">'
        + '<span class="skills-row-name">' + escHtml(s.name) + '</span>'
        + '<span class="skills-row-source ' + sourceCls + '">' + escHtml(s.source) + '</span>'
      + '</div>'
      + (s.description ? '<div class="skills-row-desc">' + escHtml(s.description) + '</div>' : '')
    + '</div>';
  }

  // ---- GitHub login (device flow via gh CLI) ----
  // Spawns `gh auth login --web`, surfaces the one-time code, resolves on exit 0.
  // gh does the keyring write so other `gh` code paths agree on where the token lives.
  function ghLoginCommand(hostname) {
    return (!hostname || hostname === 'github.com') ? 'gh auth login' : 'gh auth login --hostname ' + hostname;
  }

  function openGhLoginTerminal(hostname) {
    return window.klaus.gh.loginInTerminal(hostname || 'github.com').then(function (r) {
      if (r && r.error) {
        if (window.toast && window.toast.error) window.toast.error('Could not open a terminal: ' + r.error);
        return;
      }
      stickyInfo('Finish signing in to GitHub in your terminal, then click Re-check.');
    }, function (err) {
      if (window.toast && window.toast.error) window.toast.error('Could not open a terminal: ' + ((err && err.message) || err));
    });
  }

  function ghTerminalFallbackHtml(hostname) {
    var cmd = ghLoginCommand(hostname);
    return '<div class="gh-login-fallback">'
      + '<p>Prefer the terminal? Run this, then click Re-check in Setup:</p>'
      + '<div class="deps-fix">'
        + '<code>' + escHtml(cmd) + '</code>'
        + '<button class="deps-copy gh-login-fallback-copy" type="button" data-copy="' + escHtml(cmd) + '" aria-label="Copy ' + escHtml(cmd) + '">Copy</button>'
        + '<button class="deps-action deps-action-secondary gh-login-fallback-terminal" type="button">Open Terminal</button>'
      + '</div>'
    + '</div>';
  }

  function showGhLogin(opts) {
    var hostname = (opts && opts.hostname) || 'github.com';
    var onSuccess = (opts && opts.onSuccess) || function () {};
    var onCancel = (opts && opts.onCancel) || function () {};
    var settled = false;
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'gh-login-dialog deps-dialog';
    dialog.innerHTML =
      '<div class="deps-head">'
        + '<h2>Sign in to GitHub</h2>'
        + '<button class="deps-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="gh-login-body"><div class="skills-loading">Starting sign-in…</div>' + ghTerminalFallbackHtml(hostname) + '</div>';
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    var body = dialog.querySelector('.gh-login-body');

    function bindFallback() {
      var copy = body.querySelector('.gh-login-fallback-copy');
      if (copy) copy.addEventListener('click', function () { AppUtils.copyText(copy, copy.dataset.copy || '', 900); });
      var term = body.querySelector('.gh-login-fallback-terminal');
      if (term) {
        term.addEventListener('click', function () {
          openGhLoginTerminal(hostname);
          cleanup();
        });
      }
    }
    bindFallback();

    var unsubscribe = null;
    var closed = false;
    function cleanup() {
      if (closed) return;
      closed = true;
      if (unsubscribe) { try { unsubscribe(); } catch (_) {} unsubscribe = null; }
      window.klaus.gh.loginCancel();
      overlay.remove();
      // Notify caller only on user-cancel, not after a successful sign-in
      // (the success handler sets settled=true before tearing down).
      if (!settled) { try { onCancel(); } catch (_) {} }
    }

    overlay.addEventListener('click', function (e) { if (e.target === overlay) cleanup(); });
    dialog.querySelector('.deps-close').addEventListener('click', cleanup);

    function renderCode(code, verificationUrl) {
      body.innerHTML =
        '<p class="gh-login-step">'
          + '<span class="gh-login-num">1</span>'
          + 'Copy this one-time code:'
        + '</p>'
        + '<div class="gh-login-code-row">'
          + '<code class="gh-login-code">' + escHtml(code) + '</code>'
          + '<button class="deps-copy gh-login-copy" type="button" data-copy="' + escHtml(code) + '">Copy</button>'
        + '</div>'
        + '<p class="gh-login-step">'
          + '<span class="gh-login-num">2</span>'
          + 'Paste it at <code>' + escHtml(verificationUrl) + '</code> (a browser tab should have opened automatically).'
        + '</p>'
        + '<div class="deps-actions">'
          + '<button class="gh-login-open" type="button">Open browser</button>'
          + '<button class="deps-skip gh-login-cancel" type="button">Cancel</button>'
        + '</div>'
        + '<p class="gh-login-wait">Waiting for you to authorize…</p>'
        + ghTerminalFallbackHtml(hostname);
      bindFallback();
      body.querySelector('.gh-login-copy').addEventListener('click', function (e) {
        AppUtils.copyText(e.currentTarget, e.currentTarget.dataset.copy || '', 900);
      });
      body.querySelector('.gh-login-open').addEventListener('click', function () {
        window.klaus.gh.openExternal(verificationUrl);
      });
      body.querySelector('.gh-login-cancel').addEventListener('click', cleanup);
      body.querySelector('.gh-login-copy').focus();
      A11y.announce('Your one-time code is ' + String(code).split('').join(' ') + '. Copy it, then open the browser and paste it. Waiting for you to authorize.');
    }

    function renderError(message) {
      // Park on the dialog so the swap doesn't land focus on Retry before the error is read.
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
      dialog.focus({ preventScroll: true });
      body.innerHTML =
        '<div class="gh-login-error">'
          + '<p><strong>Sign-in failed.</strong></p>'
          + '<pre>' + escHtml(message || 'Unknown error') + '</pre>'
        + '</div>'
        + '<div class="deps-actions">'
          + '<button class="gh-login-retry" type="button">Retry</button>'
          + '<button class="deps-skip gh-login-close" type="button">Close</button>'
        + '</div>'
        + ghTerminalFallbackHtml(hostname);
      bindFallback();
      body.querySelector('.gh-login-retry').addEventListener('click', function () {
        cleanup();
        showGhLogin({ hostname: hostname, onSuccess: onSuccess });
      });
      body.querySelector('.gh-login-close').addEventListener('click', cleanup);
      var text = 'Sign-in failed: ' + (message || 'Unknown error');
      setTimeout(function () { A11y.announce(text, 'assertive'); }, 100);
      var retry = body.querySelector('.gh-login-retry');
      setTimeout(function () {
        if (document.activeElement === dialog && retry.isConnected) retry.focus();
      }, Math.min(6000, 1500 + text.length * 40));
    }

    unsubscribe = window.klaus.gh.onLoginEvent(function (evt) {
      if (closed) return;
      if (evt.type === 'code') {
        renderCode(evt.code, evt.verificationUrl);
      } else if (evt.type === 'success') {
        settled = true;
        body.innerHTML = '<div class="gh-login-success">'
          + '<p>✓ Signed in.</p>'
        + '</div>';
        if (window.toast && window.toast.success) window.toast.success('GitHub sign-in complete');
        var accounts = evt.accounts || [];
        setTimeout(function () {
          // closed=true means user already cancelled; skip both cleanup
          // (avoids double-cancel IPC) and the onSuccess callback.
          if (closed) return;
          closed = true;
          if (unsubscribe) { try { unsubscribe(); } catch (_) {} unsubscribe = null; }
          overlay.remove();
          try { onSuccess({ accounts: accounts }); } catch (_) {}
        }, 600);
      } else if (evt.type === 'error') {
        renderError(evt.message);
      } else if (evt.type === 'cancelled') {
        cleanup();
      }
    });

    window.klaus.gh.loginStart(hostname).then(function (r) {
      if (r && r.error && !closed) renderError(r.error);
    }, function (err) {
      // Rejected IPC (handler threw, channel torn down). Without this the
      // modal would sit on "Starting sign-in…" forever.
      if (!closed) renderError((err && err.message) || 'IPC failed to start sign-in.');
    });
  }

  // ---- Bitbucket App Password / Token dialog ----
  function showBitbucketLogin(opts) {
    opts = opts || {};
    var onSuccess = opts.onSuccess || function () {};
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'deps-dialog gh-login-dialog';
    dialog.innerHTML =
      '<div class="deps-head">'
        + '<h2>Connect Bitbucket</h2>'
        + '<button class="deps-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="deps-body" style="padding: 16px;">'
        + '<p style="margin: 0 0 12px 0; color: var(--text-dim); font-size: 13px;">'
          + 'Enter your Bitbucket username and an App Password or Bearer Token. App Passwords need <code>Repositories: Read/Write</code> and <code>Pull requests: Read/Write</code> permissions.'
        + '</p>'
        + '<div style="display: flex; flex-direction: column; gap: 10px;">'
          + '<label style="font-size: 12px; font-weight: 500;">Username'
            + '<input type="text" id="bb-username-input" placeholder="e.g. atlassian_user" style="display: block; width: 100%; margin-top: 4px; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--border); background: var(--bg-input); color: inherit;" />'
          + '</label>'
          + '<label style="font-size: 12px; font-weight: 500;">App Password or Token'
            + '<input type="password" id="bb-password-input" placeholder="App password or bearer token" style="display: block; width: 100%; margin-top: 4px; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--border); background: var(--bg-input); color: inherit;" />'
          + '</label>'
          + '<label style="font-size: 12px; font-weight: 500;">Host (default: bitbucket.org)'
            + '<input type="text" id="bb-host-input" value="' + escAttr(opts.hostname || 'bitbucket.org') + '" style="display: block; width: 100%; margin-top: 4px; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--border); background: var(--bg-input); color: inherit;" />'
          + '</label>'
          + '<div id="bb-login-error" role="alert" style="display: none; color: var(--danger, #ff5555); font-size: 12px;"></div>'
        + '</div>'
        + '<div class="deps-actions" style="margin-top: 16px;">'
          + '<button class="gh-login-open" id="bb-save-btn" type="button">Save Account</button>'
          + '<button class="deps-skip" id="bb-cancel-btn" type="button">Cancel</button>'
        + '</div>'
      + '</div>';

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    function cleanup() { overlay.remove(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) cleanup(); });
    dialog.querySelector('.deps-close').addEventListener('click', cleanup);
    dialog.querySelector('#bb-cancel-btn').addEventListener('click', cleanup);

    var saveBtn = dialog.querySelector('#bb-save-btn');
    var userInput = dialog.querySelector('#bb-username-input');
    var passInput = dialog.querySelector('#bb-password-input');
    var hostInput = dialog.querySelector('#bb-host-input');
    var errEl = dialog.querySelector('#bb-login-error');

    // Shown before the text is set so the alert region announces it.
    function showError(msg) {
      errEl.style.display = 'block';
      errEl.textContent = msg;
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Account';
      passInput.focus();
    }

    saveBtn.addEventListener('click', async function () {
      var username = userInput.value.trim();
      var password = passInput.value.trim();
      var hostname = hostInput.value.trim() || 'bitbucket.org';
      errEl.style.display = 'none';
      errEl.textContent = '';
      if (!username) {
        A11y.fieldError(userInput, 'Please enter a username.', userInput.closest('label'));
        return;
      }
      if (!password) {
        A11y.fieldError(passInput, 'Please enter an App Password or Token.', passInput.closest('label'));
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        var res = await window.klaus.bitbucket.saveAccount({
          username: username,
          appPassword: password,
          hostname: hostname,
          active: true,
        });
        if (res && res.error) {
          showError(res.error);
          return;
        }
        if (window.toast && window.toast.success) window.toast.success('Bitbucket account saved');
        cleanup();
        try { onSuccess(); } catch (_) {}
      } catch (err) {
        showError(err.message || 'Failed to save account.');
      }
    });
  }

  // ---- Azure DevOps personal access token dialog ----
  var AZURE_PAT_DOCS = 'https://learn.microsoft.com/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate';

  // "contoso" for an org on dev.azure.com, the host for a Server collection.
  function azureCollectionName(a) {
    if (!a) return '';
    if (a.host === 'dev.azure.com') return a.collectionUrl ? a.collectionUrl.replace(/\/+$/, '').split('/').pop() : a.collectionPath;
    return a.host;
  }

  // Where the account lives, as shown under its name: dev.azure.com/contoso, tfs.example.com/DefaultCollection.
  function azureCollectionLabel(a) {
    return String(a.collectionUrl || (a.host + '/' + a.collectionPath)).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  }

  // Catches a GitHub/GitLab/Bitbucket URL before a round trip; the main
  // process does the full parse.
  function azureUrlLooksValid(raw) {
    var s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) return false;
    if (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(s)) return true;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    var u;
    try { u = new URL(s); } catch (_) { return false; }
    var host = u.hostname.toLowerCase();
    if (/(^|\.)(github\.com|gitlab\.com|bitbucket\.org)$/.test(host)) return false;
    if (/\.visualstudio\.com$/.test(host)) return true;
    return u.pathname.split('/').filter(Boolean).length > 0;
  }

  // opts.collectionUrl prefills the URL (re-entering a token for a saved account).
  function showAzureLogin(opts) {
    opts = opts || {};
    var onSuccess = opts.onSuccess || function () {};
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'deps-dialog gh-login-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-labelledby', 'az-title');
    dialog.innerHTML =
      '<div class="deps-head">'
        + '<h2 id="az-title">Connect Azure DevOps</h2>'
        + '<button class="deps-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="deps-body" style="padding: 16px;">'
        + '<p style="margin: 0 0 12px 0; color: var(--text-dim); font-size: 13px;">'
          + 'Enter your organization URL and a personal access token. Maussian checks the token with Azure DevOps, then stores it encrypted on this computer.'
        + '</p>'
        + '<div style="display: flex; flex-direction: column; gap: 10px;">'
          + '<label class="az-field">Organization or server URL'
            + '<input type="text" id="az-url-input" placeholder="https://dev.azure.com/your-org" value="' + escAttr(opts.collectionUrl || '') + '" />'
            + '<span class="az-help">Azure DevOps Server: https://server/collection</span>'
          + '</label>'
          + '<label class="az-field">Personal access token'
            + '<input type="password" id="az-pat-input" placeholder="Paste your token" />'
          + '</label>'
          + '<p class="az-scopes">The token needs <strong>Code (Read &amp; write)</strong> and <strong>Build (Read)</strong>. <button type="button" class="az-link">How to create a PAT</button></p>'
          + '<div id="az-login-error" class="az-login-error" role="alert" style="display: none;"></div>'
        + '</div>'
      + '</div>'
      + '<div class="deps-actions">'
        + '<button class="deps-skip" id="az-cancel-btn" type="button">Cancel</button>'
        + '<button class="deps-action az-primary" id="az-save-btn" type="button">Connect</button>'
      + '</div>';

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    var busy = false;
    function cleanup() { overlay.remove(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay && !busy) cleanup(); });
    dialog.querySelector('.deps-close').addEventListener('click', cleanup);
    dialog.querySelector('#az-cancel-btn').addEventListener('click', cleanup);
    dialog.querySelector('.az-link').addEventListener('click', function () {
      Promise.resolve(window.klaus.gh.openExternal(AZURE_PAT_DOCS)).catch(function (err) {
        window.toast.error('Could not open the docs: ' + ((err && err.message) || err));
      });
    });

    var saveBtn = dialog.querySelector('#az-save-btn');
    var urlInput = dialog.querySelector('#az-url-input');
    var patInput = dialog.querySelector('#az-pat-input');
    var errEl = dialog.querySelector('#az-login-error');
    var WRONG_URL = "That isn't an Azure DevOps URL. Use https://dev.azure.com/your-org, or https://server/collection for Azure DevOps Server.";

    function setBusy(on) {
      busy = on;
      urlInput.readOnly = on;
      patInput.readOnly = on;
      if (on) {
        saveBtn.setAttribute('aria-disabled', 'true');
        saveBtn.setAttribute('aria-busy', 'true');
        saveBtn.textContent = 'Checking token…';
      } else {
        saveBtn.removeAttribute('aria-disabled');
        saveBtn.removeAttribute('aria-busy');
        saveBtn.textContent = 'Connect';
      }
    }

    // Shown before the text is set so the alert region announces it.
    function showError(msg, focusEl) {
      setBusy(false);
      errEl.style.display = 'block';
      errEl.textContent = msg;
      (focusEl || patInput).focus();
    }

    function errorMessage(res) {
      if (res.errorKind === 'unavailable') return "Maussian can't store the token securely on this system, so it wasn't saved. Set AZURE_DEVOPS_EXT_PAT instead.";
      if (res.errorKind === 'auth') return "Azure DevOps didn't accept that token. Check it hasn't expired and has Code (Read & write) and Build (Read).";
      return res.errorSummary || res.error || 'Could not connect Azure DevOps.';
    }

    (opts.collectionUrl ? patInput : urlInput).focus();

    saveBtn.addEventListener('click', async function () {
      if (busy) return;
      var collection = urlInput.value.trim();
      var pat = patInput.value.trim();
      errEl.style.display = 'none';
      errEl.textContent = '';
      if (!collection) {
        A11y.fieldError(urlInput, 'Enter your organization or server URL.', urlInput.closest('label'));
        return;
      }
      if (!azureUrlLooksValid(collection)) {
        A11y.fieldError(urlInput, WRONG_URL, urlInput.closest('label'));
        return;
      }
      if (!pat) {
        A11y.fieldError(patInput, 'Paste a personal access token.', patInput.closest('label'));
        return;
      }
      setBusy(true);
      try {
        var res = await window.klaus.azure.saveAccount(collection, pat);
        // Only a returned account is success; an error can come back with an empty message.
        if (!res || !res.account) {
          res = res || {};
          if (res.errorKind === 'input') {
            setBusy(false);
            A11y.fieldError(urlInput, WRONG_URL, urlInput.closest('label'));
            return;
          }
          showError(errorMessage(res));
          return;
        }
        if (window.toast && window.toast.success) window.toast.success('Azure DevOps account connected');
      } catch (err) {
        showError((err && err.message) || 'Could not connect Azure DevOps.');
        return;
      }
      cleanup();
      // The account is saved; a failure refreshing the caller's view is logged, not shown as a connect error.
      Promise.resolve().then(function () { return onSuccess(res && res.account); }).catch(function (err) {
        console.error('[azure] after connect:', err);
      });
    });
  }

  // ---- Git accounts (GitHub, GitLab, Bitbucket & Azure DevOps) ----
  // Every change also fires 'maussian:forge-account-changed', since most callers open this without an onChange.
  function showGhAccounts(opts) {
    opts = opts || {};
    function accountsChanged(forge) {
      window.dispatchEvent(new CustomEvent('maussian:forge-account-changed', { detail: { forge: forge, from: 'git-accounts' } }));
      if (opts.onChange) try { opts.onChange(); } catch (_) {}
    }
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'gh-accounts-dialog';
    dialog.innerHTML =
      '<div class="skills-head">'
        + '<h2>Git accounts</h2>'
        + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="gh-accounts-body" role="group" aria-label="Accounts"><div class="skills-loading">Reading accounts…</div></div>';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.skills-close').addEventListener('click', function () { overlay.remove(); });
    var body = dialog.querySelector('.gh-accounts-body');

    var focusAfter = null;
    function afterSwitch(btn, forgeLabel, result) {
      focusAfter = { forge: btn.dataset.forge, username: btn.dataset.username };
      if (result && result.error) {
        window.toast.error('Switch failed: ' + result.error);
        refresh();
        return;
      }
      A11y.announce(forgeLabel + ' account switched to ' + btn.dataset.username);
      refresh();
      accountsChanged(btn.dataset.forge);
    }

    async function refresh() {
      // Park focus on the list so the loading swap doesn't bounce it to Close and back.
      if (body.contains(document.activeElement)) {
        body.setAttribute('tabindex', '-1');
        body.focus({ preventScroll: true });
      }
      body.innerHTML = '<div class="skills-loading">Reading accounts…</div>';
      var ghRes = null, glabRes = null, bbRes = null, azRes = null;
      try { ghRes = await window.klaus.gh.listAccounts(); } catch (_) {}
      try { if (window.klaus.glab) glabRes = await window.klaus.glab.listAccounts(); } catch (_) {}
      try { if (window.klaus.bitbucket) bbRes = await window.klaus.bitbucket.listAccounts(); } catch (_) {}
      var azErr = null;
      try { if (window.klaus.azure) azRes = await window.klaus.azure.listAccounts(); } catch (err) { azErr = (err && err.message) || String(err); }

      var ghAccounts = (ghRes && ghRes.accounts) || [];
      var glabAccounts = (glabRes && glabRes.accounts) || [];
      var bbAccounts = (bbRes && bbRes.accounts) || [];
      var azAccounts = (azRes && azRes.accounts) || [];

      var html = '<p class="gh-accounts-intro">Maussian uses whichever account is active for GitHub, GitLab, Bitbucket, and Azure DevOps operations.</p>';

      // Section: GitHub
      html += '<h3 class="git-accounts-section-title">GitHub</h3>';
      if (ghAccounts.length === 0) {
        html += '<div class="git-accounts-empty-hint">'
          + '<p style="margin: 0 0 6px 0;">No GitHub accounts signed in.</p>'
          + '<button class="gh-account-add" id="gh-signin-btn" type="button">Sign in to GitHub</button>'
        + '</div>';
      } else {
        html += ghAccounts.map(function (a) {
          var classes = 'gh-account-row';
          if (a.active) classes += ' active';
          if (!a.valid) classes += ' invalid';
          var status;
          if (!a.valid) status = '<span class="gh-account-status invalid" title="' + escHtml(a.reason || 'Token invalid') + '">' + escHtml(a.reason || 'Token invalid') + '</span><span class="gh-account-action">Re-auth</span>';
          else if (a.active) status = '<span class="gh-account-badge">active</span>';
          else status = '<span class="gh-account-action">Switch</span>';
          var disabledAttr = (a.active && a.valid) ? ' aria-disabled="true" aria-current="true"' : '';
          var actionAttr = !a.valid ? 'reauth' : 'switch';
          return '<button class="' + classes + '" type="button"'
            + ' data-forge="github" data-username="' + escHtml(a.username) + '"'
            + ' data-action="' + actionAttr + '"' + disabledAttr + '>'
            + '<span class="gh-account-name">' + escHtml(a.username) + '</span>'
            + status
          + '</button>';
        }).join('')
        + '<div class="gh-accounts-foot">'
          + '<button class="gh-account-add" id="gh-signin-btn" type="button">+ Add GitHub account</button>'
        + '</div>';
      }

      // Section: GitLab
      html += '<h3 class="git-accounts-section-title">GitLab</h3>';
      if (glabAccounts.length === 0) {
        html += '<div class="git-accounts-empty-hint">'
          + '<p style="margin: 0 0 6px 0;">No GitLab accounts connected. Connect via GitLab CLI (<code>glab</code>) to review MRs.</p>'
          + '<button class="gh-account-add" id="glab-add-btn" type="button">+ Connect GitLab (glab auth login)</button>'
        + '</div>';
      } else {
        html += glabAccounts.map(function (a) {
          var classes = 'gh-account-row';
          if (a.active) classes += ' active';
          if (a.valid === false) classes += ' invalid';
          var status;
          if (a.valid === false) status = '<span class="gh-account-status invalid">Token invalid</span><span class="gh-account-action">Sign in</span>';
          else if (a.active) status = '<span class="gh-account-badge">active</span>';
          else status = '<span class="gh-account-action">Switch</span>';
          var disabledAttr = (a.active && a.valid !== false) ? ' aria-disabled="true" aria-current="true"' : '';
          var hostLabel = a.hostname && a.hostname !== 'gitlab.com' ? ' (' + a.hostname + ')' : '';
          return '<button class="' + classes + '" type="button"'
            + ' data-forge="gitlab" data-username="' + escHtml(a.username) + '" data-hostname="' + escHtml(a.hostname || 'gitlab.com') + '"'
            + ' data-action="' + (a.valid === false ? 'glab-reauth' : 'glab-switch') + '"' + disabledAttr + '>'
            + '<span class="gh-account-name">' + escHtml(a.username) + '<span style="font-weight:normal;color:var(--text-dim);font-size:11px;">' + escHtml(hostLabel) + '</span></span>'
            + status
          + '</button>';
        }).join('')
        + '<div class="gh-accounts-foot">'
          + '<button class="gh-account-add" id="glab-add-btn" type="button">+ Add another GitLab account</button>'
        + '</div>';
      }

      // Section: Bitbucket
      html += '<h3 class="git-accounts-section-title">Bitbucket</h3>';
      if (bbAccounts.length === 0) {
        html += '<div class="git-accounts-empty-hint">'
          + '<p style="margin: 0 0 6px 0;">No Bitbucket accounts connected.</p>'
          + '<button class="gh-account-add" id="bb-add-btn" type="button">+ Connect Bitbucket (App Password / Token)</button>'
        + '</div>';
      } else {
        html += bbAccounts.map(function (a) {
          var classes = 'gh-account-row';
          if (a.active) classes += ' active';
          var status;
          if (a.active) status = '<span class="gh-account-badge">active</span>';
          else status = '<span class="gh-account-action">Switch</span>';
          var disabledAttr = a.active ? ' aria-disabled="true" aria-current="true"' : '';
          var hostLabel = a.hostname && a.hostname !== 'bitbucket.org' ? ' (' + a.hostname + ')' : '';
          return '<button class="' + classes + '" type="button"'
            + ' data-forge="bitbucket" data-username="' + escHtml(a.username) + '" data-hostname="' + escHtml(a.hostname || 'bitbucket.org') + '"'
            + ' data-action="bb-switch"' + disabledAttr + '>'
            + '<span class="gh-account-name">' + escHtml(a.username) + '<span style="font-weight:normal;color:var(--text-dim);font-size:11px;">' + escHtml(hostLabel) + '</span></span>'
            + status
          + '</button>';
        }).join('')
        + '<div class="gh-accounts-foot">'
          + '<button class="gh-account-add" id="bb-add-btn" type="button">+ Add Bitbucket account</button>'
        + '</div>';
      }

      // Section: Azure DevOps. Rows are buttons, so Remove sits beside each row.
      html += '<h3 class="git-accounts-section-title">Azure DevOps</h3>';
      if (azErr) {
        // Not the empty state: offering Connect here would have people re-enter tokens that are still saved.
        html += '<div class="git-accounts-empty-hint" role="alert"><p style="margin: 0;">Couldn\u2019t read Azure DevOps accounts: ' + escHtml(azErr) + '</p></div>';
      } else if (azAccounts.length === 0) {
        html += '<div class="git-accounts-empty-hint">'
          + '<p style="margin: 0 0 6px 0;">No Azure DevOps accounts connected.</p>'
          + '<button class="gh-account-add" id="az-add-btn" type="button">+ Connect Azure DevOps (personal access token)</button>'
        + '</div>';
      } else {
        var reentry = azAccounts.filter(function (a) { return a.needsReentry; });
        html += azAccounts.map(function (a) {
          var where = azureCollectionLabel(a);
          var classes = 'gh-account-row';
          if (a.active) classes += ' active';
          if (a.needsReentry) classes += ' invalid';
          var status;
          if (a.needsReentry) status = '<span class="gh-account-action">Re-enter PAT</span>';
          else if (a.active) status = '<span class="gh-account-badge">active</span>';
          else status = '<span class="gh-account-action">Switch</span>';
          var disabledAttr = (a.active && !a.needsReentry) ? ' aria-disabled="true" aria-current="true"' : '';
          return '<div class="gh-account-row-wrap">'
            + '<button class="' + classes + '" type="button"'
              + ' data-forge="azure" data-username="' + escHtml(a.id) + '" data-collection-url="' + escHtml(a.collectionUrl || '') + '"'
              + ' data-action="' + (a.needsReentry ? 'az-reenter' : 'az-switch') + '"' + disabledAttr + '>'
              + '<span class="gh-account-name">' + escHtml(a.user)
                + '<span class="gh-account-sub">' + escHtml(where) + '</span>'
                + (a.needsReentry ? '<span class="gh-account-sub gh-account-sub-invalid">Can\u2019t read the saved token</span>' : '')
              + '</span>'
              + status
            + '</button>'
            + '<button class="gh-account-remove" type="button" data-id="' + escHtml(a.id) + '"'
              + ' aria-label="' + escHtml('Remove ' + a.user + ' (' + where + ')') + '">Remove</button>'
          + '</div>';
        }).join('')
        + reentry.map(function (a) {
          return '<p class="gh-accounts-intro" style="margin: 2px 0 0;">Maussian couldn\u2019t read the saved token for ' + escHtml(azureCollectionLabel(a))
            + '. This happens after the system keychain is reset. Enter the token again to keep using this account.</p>';
        }).join('')
        + '<div class="gh-accounts-foot">'
          + '<button class="gh-account-add" id="az-add-btn" type="button">+ Add Azure DevOps account</button>'
        + '</div>';
      }

      body.innerHTML = html;

      var azAddBtn = body.querySelector('#az-add-btn');
      if (azAddBtn) {
        azAddBtn.addEventListener('click', function () {
          showAzureLogin({ onSuccess: function () { refresh(); accountsChanged('azure'); } });
        });
      }

      var ghAddBtn = body.querySelector('#gh-signin-btn');
      if (ghAddBtn) {
        ghAddBtn.addEventListener('click', function () {
          showGhLogin({ onSuccess: function () { refresh(); accountsChanged('github'); } });
        });
      }

      var glabAddBtn = body.querySelector('#glab-add-btn');
      if (glabAddBtn) {
        glabAddBtn.addEventListener('click', async function () {
          if (await window.CopyCommand.copyCommand('glab auth login')) {
            stickyInfo("Copied 'glab auth login' to clipboard. Run it in your terminal, then re-open this dialog.");
          } else {
            stickyInfo("Couldn't copy. Run `glab auth login` in your terminal, then re-open this dialog.");
          }
        });
      }

      var bbAddBtn = body.querySelector('#bb-add-btn');
      if (bbAddBtn) {
        bbAddBtn.addEventListener('click', function () {
          showBitbucketLogin({ onSuccess: function () { refresh(); accountsChanged('bitbucket'); } });
        });
      }

      if (focusAfter) {
        var again = body.querySelector('.gh-account-row[data-forge="' + focusAfter.forge + '"][data-username="' + cssEscape(focusAfter.username) + '"]');
        focusAfter = null;
        if (again) again.focus();
      }

      body.querySelectorAll('.gh-account-row[data-forge="github"]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (btn.getAttribute('aria-disabled') === 'true') return;
          var username = btn.dataset.username;
          var action = btn.dataset.action;
          if (action === 'reauth') {
            showGhLogin({ onSuccess: function () { refresh(); accountsChanged('github'); } });
            return;
          }
          btn.setAttribute('aria-disabled', 'true');
          var orig = btn.querySelector('.gh-account-action');
          if (orig) orig.textContent = 'Switching…';
          var result = await window.klaus.gh.switchAccount(username);
          if (result && result.needsLogin) {
            var row = { forge: 'github', username: username };
            showGhLogin({
              onSuccess: function () { focusAfter = row; refresh(); accountsChanged('github'); },
              // A cancelled sign-in re-renders the list so the row isn't left stuck on "Switching…".
              onCancel: function () { focusAfter = row; refresh(); },
            });
            return;
          }
          afterSwitch(btn, 'GitHub', result);
        });
      });

      body.querySelectorAll('.gh-account-row[data-forge="gitlab"]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (btn.getAttribute('aria-disabled') === 'true') return;
          var username = btn.dataset.username;
          var hostname = btn.dataset.hostname;
          var action = btn.dataset.action;
          if (action === 'glab-reauth') {
            var reauthCmd = 'glab auth login --hostname ' + hostname;
            if (await window.CopyCommand.copyCommand(reauthCmd)) {
              stickyInfo("Copied '" + reauthCmd + "' to clipboard. Run it in your terminal.");
            } else {
              stickyInfo("Couldn't copy. Run `" + reauthCmd + '` in your terminal.');
            }
            return;
          }
          btn.setAttribute('aria-disabled', 'true');
          var orig = btn.querySelector('.gh-account-action');
          if (orig) orig.textContent = 'Switching…';
          var result = await window.klaus.glab.switchAccount(username, hostname);
          afterSwitch(btn, 'GitLab', result);
        });
      });

      body.querySelectorAll('.gh-account-row[data-forge="bitbucket"]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (btn.getAttribute('aria-disabled') === 'true') return;
          var username = btn.dataset.username;
          var hostname = btn.dataset.hostname;
          btn.setAttribute('aria-disabled', 'true');
          var orig = btn.querySelector('.gh-account-action');
          if (orig) orig.textContent = 'Switching…';
          var result = await window.klaus.bitbucket.switchAccount(username, hostname);
          afterSwitch(btn, 'Bitbucket', result);
        });
      });

      body.querySelectorAll('.gh-account-row[data-forge="azure"]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (btn.getAttribute('aria-disabled') === 'true') return;
          if (btn.dataset.action === 'az-reenter') {
            var row = { forge: 'azure', username: btn.dataset.username };
            showAzureLogin({
              collectionUrl: btn.dataset.collectionUrl,
              onSuccess: function () { focusAfter = row; refresh(); accountsChanged('azure'); },
            });
            return;
          }
          btn.setAttribute('aria-disabled', 'true');
          var orig = btn.querySelector('.gh-account-action');
          if (orig) orig.textContent = 'Switching\u2026';
          var result;
          try {
            result = await window.klaus.azure.switchAccount(btn.dataset.username);
            if (result && result.ok === false) result = { error: result.error || 'account not found' };
          } catch (err) {
            result = { error: (err && err.message) || String(err) };
          }
          afterSwitch(btn, 'Azure DevOps', result);
        });
      });

      body.querySelectorAll('.gh-account-remove').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          if (!window.confirm(btn.getAttribute('aria-label') + '? Its saved token is deleted from this computer.')) return;
          try {
            var result = await window.klaus.azure.removeAccount(btn.dataset.id);
            if (!result || !result.ok) {
              window.toast.error('Could not remove the account' + (result && result.error ? ': ' + result.error : '.'));
            } else {
              A11y.announce('Azure DevOps account removed');
              accountsChanged('azure');
            }
          } catch (err) {
            window.toast.error('Could not remove the account: ' + ((err && err.message) || err));
          } finally {
            refresh();
          }
        });
      });
    }
    refresh();
  }

  // ---- Memory (CLAUDE.md) ----
  function showMemory() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'skills-dialog';
    dialog.innerHTML =
      '<div class="skills-head">'
        + '<h2>Memory (CLAUDE.md)</h2>'
        + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="skills-body">'
        + '<div class="skills-list-pane"><div class="skills-loading">Reading\u2026</div></div>'
        + '<div class="skills-preview-pane"><div class="skills-preview-empty">Select a scope on the left.</div></div>'
      + '</div>';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.skills-close').addEventListener('click', function () { overlay.remove(); });
    var listPane = dialog.querySelector('.skills-list-pane');
    var previewPane = dialog.querySelector('.skills-preview-pane');

    function refresh(targetPath) {
      window.klaus.skills.listMemory().then(function (r) {
        var entries = (r && r.entries) || [];
        listPane.innerHTML =
          '<div class="skills-section-head">Scopes <span class="skills-section-count">' + entries.length + '</span></div>'
          + '<div class="skills-list">' + entries.map(function (e) {
            var sourceCls = e.kind === 'user' ? 'skills-source-user' : 'skills-source-project';
            var statusCls = e.exists ? 'memory-exists' : 'memory-missing';
            return '<div class="skills-row ' + statusCls + '" data-path="' + cssEscape(e.path) + '" data-exists="' + (e.exists ? '1' : '0') + '" title="' + escHtml(e.path) + '">'
              + '<div class="skills-row-main">'
                + '<span class="skills-row-name">' + escHtml(e.scope) + '</span>'
                + '<span class="skills-row-source ' + sourceCls + '">' + escHtml(e.scope) + '</span>'
              + '</div>'
              + '<div class="skills-row-desc">' + (e.exists ? 'CLAUDE.md exists' : 'No CLAUDE.md yet') + '</div>'
            + '</div>';
          }).join('') + '</div>';
        listPane.querySelectorAll('.skills-row').forEach(function (row) {
          row.addEventListener('click', function () {
            listPane.querySelectorAll('.skills-row').forEach(function (r) { r.classList.remove('selected'); });
            row.classList.add('selected');
            var p = row.dataset.path;
            var exists = row.dataset.exists === '1';
            if (exists) {
              loadSkillPreview(previewPane, p, p.split('/').pop());
            } else {
              renderMemoryCreate(previewPane, p, function () { refresh(p); });
            }
          });
        });
        wireSelectableRows(listPane);
        var target = targetPath
          ? listPane.querySelector('.skills-row[data-path="' + cssEscape(targetPath) + '"]')
          : listPane.querySelector('.skills-row');
        if (target) target.click();
      });
    }
    refresh();
  }

  function renderMemoryCreate(pane, filePath, onCreated) {
    pane.innerHTML =
      '<div class="skills-preview-head">'
        + '<div class="skills-preview-title">No CLAUDE.md here yet</div>'
      + '</div>'
      + '<div class="skills-preview-path">' + escHtml(filePath) + '</div>'
      + '<div class="skills-create-form">'
        + '<p class="skills-create-hint" style="margin:0">Create a starter CLAUDE.md for this scope. You can edit it in place after.</p>'
        + '<div class="skills-create-error" role="alert" hidden></div>'
        + '<div class="skills-create-actions">'
          + '<button class="skills-create-go" type="button">Create CLAUDE.md</button>'
        + '</div>'
      + '</div>';
    var go = pane.querySelector('.skills-create-go');
    var err = pane.querySelector('.skills-create-error');
    go.addEventListener('click', async function () {
      go.disabled = true;
      go.textContent = 'Creating\u2026';
      var r = await window.klaus.skills.createMemory(filePath);
      if (r && r.error) {
        err.hidden = false;
        err.textContent = r.error;
        go.disabled = false;
        go.textContent = 'Create CLAUDE.md';
        go.focus();
        return;
      }
      if (typeof onCreated === 'function') onCreated();
    });
  }

  // ---- Keyboard shortcuts ----
  function shortcutList() {
    var key = AppUtils.shortcutLabel;
    var mac = AppUtils.isMac();
    return [
      { keys: 'F6 / Shift+F6', label: 'Move focus to the next / previous area (sidebar, terminals, changes panel, editor); also leaves a terminal' },
      { keys: 'Shift+F10', label: 'Open the context menu for the focused item' },
      { keys: AppUtils.appShortcutLabel('palette'), label: 'Open command palette' },
      { keys: AppUtils.appShortcutLabel('quickOpen'), label: 'Quick open a file' },
      { keys: AppUtils.appShortcutLabel('slash'), label: 'Run a slash command in the active terminal' },
      { keys: AppUtils.appShortcutLabel('diff'), label: 'Toggle changes panel for current task' },
      { keys: AppUtils.appShortcutLabel('reopenTab'), label: 'Reopen the last closed tab' },
      { keys: mac ? '\u2318\u21e7A' : 'Ctrl+Shift+A', label: 'Show active agents' },
      { keys: 'Hold ' + AppUtils.appShortcutLabel('voiceDictate'), label: 'Dictate into the active agent (voice input on)' },
      { keys: 'Hold ' + AppUtils.appShortcutLabel('voiceCommand'), label: 'Speak a command, e.g. "open pr review" (voice input on)' },
      { keys: 'F1', label: 'Show this list' },
      { keys: key('f'), label: 'Search inside the active terminal' },
      { keys: AppUtils.clearShortcutLabel(), label: 'Clear the active terminal' },
      { keys: key('Equal') + ' / ' + key('Minus'), label: 'Zoom terminal text in / out' },
      { keys: key('Digit0'), label: 'Reset terminal zoom' },
      { keys: mac ? '\u2318N' : 'Ctrl+N', label: 'New window' },
      { keys: (mac ? '\u2318' : 'Ctrl+') + '\u23CE in any composer', label: 'Submit comment / reply / save' },
      { keys: 'Esc', label: 'Close dialog, menu or composer' },
      { keys: 'Double-click task name', label: 'Rename a task' },
      { keys: 'Drag task row', label: 'Reorder tasks in the sidebar' },
    ];
  }

  function showShortcuts() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'shortcuts-dialog';
    dialog.innerHTML =
      '<div class="skills-head">'
        + '<h2>Keyboard shortcuts</h2>'
        + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="shortcuts-body">'
        + shortcutList().map(function (s) {
          return '<div class="shortcuts-row">'
            + '<span class="shortcuts-keys">' + escHtml(s.keys) + '</span>'
            + '<span class="shortcuts-label">' + escHtml(s.label) + '</span>'
          + '</div>';
        }).join('')
      + '</div>';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.skills-close').addEventListener('click', function () { overlay.remove(); });
  }

  // ---- MCP servers ----
  // Full manager: view configured servers across every agent, add from a catalog
  // (or custom), and remove. Format-aware read/write lives in main/util/mcp-config.js.
  function showMcpServers() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'skills-dialog mcp-dialog';
    overlay.appendChild(dialog);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);

    var catalog = [];
    var categories = [];
    var targets = [];

    function close() { overlay.remove(); }

    function loadingView(msg) {
      dialog.innerHTML =
        '<div class="skills-head"><h2>MCP servers</h2>'
          + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button></div>'
        + '<div class="mcp-body"><div class="skills-loading">' + escHtml(msg) + '</div></div>';
      dialog.querySelector('.skills-close').addEventListener('click', close);
    }

    loadingView('Reading MCP configs\u2026');

    Promise.all([window.klaus.mcp.catalog(), window.klaus.mcp.targets()])
      .then(function (res) {
        catalog = (res[0] && res[0].catalog) || [];
        categories = (res[0] && res[0].categories) || [];
        targets = (res[1] && res[1].targets) || [];
        showList();
      })
      .catch(function () { loadingView('Could not load MCP data.'); });

    // ---- List view ----
    function showList() {
      loadingView('Reading MCP configs\u2026');
      window.klaus.mcp.list().then(function (r) {
        var groups = groupServers((r && r.servers) || []);
        dialog.innerHTML =
          '<div class="skills-head">'
            + '<h2>MCP servers</h2>'
            + '<div class="skills-head-actions">'
              + '<button class="skills-new mcp-add-open" type="button">+ Add server</button>'
              + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
            + '</div>'
          + '</div>'
          + '<div class="mcp-body">' + listBody(groups) + '</div>';
        dialog.querySelector('.skills-close').addEventListener('click', close);
        dialog.querySelector('.mcp-add-open').addEventListener('click', function () { showAdd(null); });
        wireRemove(groups);
        annotateStatus();
      });
    }

    // A server can live in several agents' configs (one "add" fans out). Collapse
    // those into one row keyed by name + scope + definition, so Notion on 6 agents
    // reads as one Notion with six badges, not six rows.
    function groupServers(servers) {
      var map = {};
      var order = [];
      servers.forEach(function (s) {
        var detail = s.type === 'stdio'
          ? (s.command + (s.args && s.args.length ? ' ' + s.args.join(' ') : ''))
          : s.url;
        var key = [s.name, s.scope, s.projectName || '', s.type, detail, (s.envKeys || []).join(',')].join('\u0000');
        if (!map[key]) {
          map[key] = { name: s.name, scope: s.scope, projectName: s.projectName, type: s.type, detail: detail, envKeys: s.envKeys || [], members: [] };
          order.push(key);
        }
        map[key].members.push({ agentId: s.agentId, agentName: s.agentName, sourceFile: s.sourceFile });
      });
      return order.map(function (k) { return map[k]; });
    }

    function listBody(groups) {
      if (!groups.length) {
        return '<div class="skills-empty">'
          + '<p>No MCP servers configured yet.</p>'
          + '<p class="skills-empty-hint">Click \u201cAdd server\u201d to connect GitHub, Slack, Linear, Jira, Datadog and more \u2014 across Claude, Codex, Cursor, Antigravity and the other agents Maussian drives.</p>'
        + '</div>';
      }
      return '<div class="skills-section-head">Configured <span class="skills-section-count">' + groups.length + '</span></div>'
        + '<div class="skills-list">' + groups.map(groupRowHtml).join('') + '</div>';
    }

    function groupRowHtml(g, i) {
      var scopeLabel = g.scope === 'project' ? ('project' + (g.projectName ? ': ' + g.projectName : '')) : 'user';
      var title = g.members.map(function (m) { return m.sourceFile; }).join('\n');
      var badges = g.members.map(function (m) { return '<span class="mcp-agent-badge">' + escHtml(m.agentName) + '</span>'; }).join('');
      return '<div class="skills-row mcp-row" title="' + escHtml(title) + '">'
        + '<div class="skills-row-main">'
          + '<span class="skills-row-name">' + escHtml(g.name) + '</span>'
          + '<span class="mcp-conn mcp-conn-loading" data-name="' + escHtml(g.name) + '">checking…</span>'
          + '<button class="mcp-connect mcp-hidden" type="button" data-name="' + escHtml(g.name) + '" title="Sign in to this server (opens your browser)" aria-label="Connect ' + escHtml(g.name) + '">Connect</button>'
          + '<span class="skills-row-source ' + (g.scope === 'user' ? 'skills-source-user' : 'skills-source-project') + '">' + escHtml(scopeLabel) + '</span>'
          + '<span class="mcp-type">' + escHtml(g.type) + '</span>'
          + '<button class="mcp-remove" type="button" data-index="' + i + '" title="Remove from all of its agents" aria-label="Remove ' + escHtml(g.name) + ' from all of its agents">&times;</button>'
        + '</div>'
        + '<div class="skills-row-desc mcp-agent-badges">' + badges + '</div>'
        + '<div class="skills-row-desc"><code class="mcp-cmd">' + escHtml(g.detail) + '</code></div>'
        + (g.envKeys.length
          ? '<div class="skills-row-desc">env: ' + g.envKeys.map(function (k) { return '<code class="mcp-envkey">' + escHtml(k) + '</code>'; }).join(' ') + '</div>'
          : '')
        + '<div class="mcp-authbox mcp-hidden"></div>'
      + '</div>';
    }

    function wireRemove(groups) {
      dialog.querySelectorAll('.mcp-remove').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var g = groups[parseInt(btn.dataset.index, 10)];
          if (!g) return;
          var where = g.members.length > 1 ? g.members.length + ' agents' : g.members[0].agentName;
          if (!window.confirm('Remove \u201c' + g.name + '\u201d from ' + where + ' (' + g.scope + ' scope)?')) return;
          btn.disabled = true;
          Promise.all(g.members.map(function (m) {
            return window.klaus.mcp.remove(m.agentId, g.scope, g.name);
          })).then(function (results) {
            var err = results.filter(function (r) { return !r || r.error; })[0];
            if (err && window.toast) window.toast.error((err && err.error) || 'Remove failed');
            else if (window.toast) window.toast.success('Removed ' + g.name);
            showList();
          });
        });
      });
    }

    // Live connection status, health-checked by `claude mcp list`. Runs async
    // (the check takes a few seconds) and fills each row's pill when it returns.
    // Servers Claude doesn't have configured get no pill (status is Claude-only).
    var STATUS_LABEL = { connected: 'connected', auth: 'needs auth', partial: 'tools failed', failed: 'not connected', unknown: '' };
    // `recheckName` is the server whose Recheck the user pressed; without it only problems are summarised.
    function annotateStatus(recheckName) {
      window.klaus.mcp.status().then(function (r) {
        var byName = (r && r.byName) || {};
        var sourceErr = r && r.error;
        announceStatus(byName, recheckName);
        dialog.querySelectorAll('.mcp-row').forEach(function (row) {
          var el = row.querySelector('.mcp-conn');
          if (!el) return;
          var connect = row.querySelector('.mcp-connect');
          var st = byName[el.dataset.name];
          if (!st) {
            // No Claude-side status for this server — leave it blank rather than
            // implying a failure (it may only live in other agents).
            el.className = 'mcp-conn mcp-conn-none';
            el.textContent = '';
            el.title = sourceErr ? 'Status check unavailable' : 'Not in Claude — status unknown';
            if (connect) connect.classList.add('mcp-hidden');
            return;
          }
          el.className = 'mcp-conn mcp-conn-' + st.status;
          el.textContent = STATUS_LABEL[st.status] || st.text;
          el.title = st.text + ' (via claude mcp list)';
          // Offer a sign-in button only when the server actually needs auth.
          if (connect) {
            if (st.status === 'auth') { connect.classList.remove('mcp-hidden'); wireConnect(connect); }
            else { connect.classList.add('mcp-hidden'); connect.setAttribute('aria-expanded', 'false'); }
          }
          // Once connected, retire any open sign-in instructions for this row.
          if (st.status === 'connected') {
            var doneBox = row.querySelector('.mcp-authbox');
            var hadFocus = doneBox && doneBox.contains(document.activeElement);
            if (doneBox) { doneBox.classList.add('mcp-hidden'); doneBox.innerHTML = ''; }
            if (hadFocus) {
              el.tabIndex = -1;
              el.setAttribute('aria-label', el.dataset.name + ': connected');
              el.focus();
            }
          }
        });
      }).catch(function () {
        dialog.querySelectorAll('.mcp-conn').forEach(function (el) { el.className = 'mcp-conn mcp-conn-none'; el.textContent = ''; });
        if (recheckName) A11y.announce('Could not check the status of ' + recheckName, 'assertive');
      });
    }

    function announceStatus(byName, recheckName) {
      if (recheckName) {
        var st = byName[recheckName];
        A11y.announce(recheckName + ': ' + (st ? (STATUS_LABEL[st.status] || st.text) : 'status unknown'));
        return;
      }
      var counts = {};
      Object.keys(byName).forEach(function (n) {
        var label = STATUS_LABEL[byName[n].status];
        if (label && byName[n].status !== 'connected') counts[label] = (counts[label] || 0) + 1;
      });
      var parts = Object.keys(counts).map(function (label) { return counts[label] + ' ' + label; });
      if (parts.length) A11y.announce('MCP servers: ' + parts.join(', '));
    }

    // Sign-in for a needs-auth server. `claude mcp login` is interactive, so it
    // can't run headless; the Connect button opens a persistent instructions box
    // that launches the flow in a real terminal. Stays until closed.
    var authBoxSeq = 0;
    function wireConnect(btn) {
      if (btn._wired) return;
      btn._wired = true;
      var row = btn.closest('.mcp-row');
      var box = row && row.querySelector('.mcp-authbox');
      if (!box) return;
      box.id = box.id || 'mcp-authbox-' + (++authBoxSeq);
      btn.setAttribute('aria-controls', box.id);
      btn.setAttribute('aria-expanded', 'false');
      function closeBox() {
        var hadFocus = box.contains(document.activeElement);
        box.classList.add('mcp-hidden');
        box.innerHTML = '';
        btn.setAttribute('aria-expanded', 'false');
        if (hadFocus && !btn.classList.contains('mcp-hidden')) btn.focus();
      }
      btn.addEventListener('click', function () {
        var name = btn.dataset.name;
        if (!box.classList.contains('mcp-hidden')) { closeBox(); return; }
        var cmd = 'claude mcp login ' + name;
        box.innerHTML =
          '<div class="mcp-auth-head">Sign in to ' + escHtml(name)
            + '<button class="mcp-auth-close" type="button" title="Close" aria-label="Close sign-in for ' + escHtml(name) + '">&times;</button></div>'
          + '<div class="mcp-auth-text">This server uses an interactive sign-in. Open a terminal, approve access in your browser, then paste the redirect URL back into the terminal when it asks. Come back and Recheck when done.</div>'
          + '<pre class="mcp-exports">' + escHtml(cmd) + '</pre>'
          + '<div class="mcp-setup-actions">'
            + '<button class="mcp-connect mcp-auth-open" type="button">Open in Terminal</button>'
            + '<button class="skills-create-cancel mcp-auth-copy" type="button">Copy command</button>'
            + '<button class="skills-create-cancel mcp-auth-recheck" type="button">Recheck status</button>'
          + '</div>';
        box.classList.remove('mcp-hidden');
        btn.setAttribute('aria-expanded', 'true');
        box.querySelector('.mcp-auth-close').addEventListener('click', closeBox);
        box.querySelector('.mcp-auth-open').addEventListener('click', function () {
          window.klaus.mcp.loginTerminal(name).then(function (r) {
            if (r && r.error) { if (window.toast) window.toast.error('Could not open a terminal: ' + r.error); return; }
            stickyInfo('Terminal opened — finish signing in there, then Recheck.');
          });
        });
        box.querySelector('.mcp-auth-copy').addEventListener('click', async function () {
          if (await window.CopyCommand.copyCommand(cmd)) {
            if (window.toast) window.toast.success('Copied');
          } else {
            stickyInfo("Couldn't copy. Run `" + cmd + '` in your terminal.');
          }
        });
        box.querySelector('.mcp-auth-recheck').addEventListener('click', function () {
          A11y.announce('Checking ' + name + '…');
          annotateStatus(name);
        });
      });
    }

    // ---- Add view ----
    function showAdd(entry) {
      dialog.innerHTML =
        '<div class="skills-head">'
          + '<h2>Add MCP server</h2>'
          + '<div class="skills-head-actions">'
            + '<button class="skills-create-cancel mcp-back" type="button">\u2190 Back</button>'
            + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
          + '</div>'
        + '</div>'
        + '<div class="mcp-body">'
          + catalogGrid()
          + formHtml(entry)
        + '</div>';
      dialog.querySelector('.skills-close').addEventListener('click', close);
      dialog.querySelector('.mcp-back').addEventListener('click', showList);
      dialog.querySelectorAll('.mcp-card').forEach(function (card) {
        card.addEventListener('click', function () {
          var id = card.dataset.id;
          showAdd(id ? catalog.find(function (c) { return c.id === id; }) : null);
          dialog.querySelector('#mcp-name').focus();
        });
      });
      wireForm(entry);
    }

    function catalogGrid() {
      var html = '<div class="skills-section-head">Catalog</div><div class="mcp-catalog">';
      categories.forEach(function (cat) {
        var items = catalog.filter(function (c) { return c.category === cat; });
        if (!items.length) return;
        html += '<div class="mcp-cat-label">' + escHtml(cat) + '</div><div class="mcp-card-grid">';
        items.forEach(function (c) {
          var tag = c.auth === 'oauth' ? '<span class="mcp-card-tag">OAuth</span>'
            : (c.auth === 'env' ? '<span class="mcp-card-tag">env</span>' : '');
          html += '<button class="mcp-card" type="button" data-id="' + escHtml(c.id) + '">'
            + '<span class="mcp-card-name">' + escHtml(c.name) + tag + '</span>'
            + '<span class="mcp-card-desc">' + escHtml(c.description || '') + '</span>'
          + '</button>';
        });
        html += '</div>';
      });
      html += '<div class="mcp-card-grid"><button class="mcp-card mcp-card-custom" type="button" data-id="">'
        + '<span class="mcp-card-name">Custom server\u2026</span>'
        + '<span class="mcp-card-desc">Enter command/URL by hand</span></button></div>';
      html += '</div>';
      return html;
    }

    function formHtml(entry) {
      entry = entry || {};
      var type = entry.type || 'stdio';
      var isRemote = type === 'http' || type === 'sse';
      var f = '<div class="skills-section-head">' + (entry.id ? escHtml(entry.name) : 'Custom server') + '</div>';
      f += '<div class="mcp-form">';
      if (entry.note) f += '<div class="mcp-note">' + escHtml(entry.note) + '</div>';
      f += row('Name', '<input class="skills-create-name mcp-in" id="mcp-name" spellcheck="false" value="' + escHtml(entry.id || '') + '" placeholder="my-server">', 'mcp-name');
      f += row('Transport',
        '<select class="skills-create-scope mcp-in" id="mcp-type">'
          + opt('stdio', 'stdio (local command)', type)
          + opt('http', 'http (remote)', type)
          + opt('sse', 'sse (remote)', type)
        + '</select>', 'mcp-type');
      // stdio fields
      f += '<div id="mcp-stdio" class="' + (isRemote ? 'mcp-hidden' : '') + '">';
      f += row('Command', '<input class="skills-create-name mcp-in" id="mcp-command" spellcheck="false" value="' + escHtml(entry.command || '') + '" placeholder="npx">', 'mcp-command');
      f += row('Args', '<input class="skills-create-name mcp-in" id="mcp-args" spellcheck="false" value="' + escHtml((entry.args || []).join(' ')) + '" placeholder="-y some-package">', 'mcp-args');
      (entry.requiredArgs || []).forEach(function (a, idx) {
        f += row(a.label, '<input class="skills-create-name mcp-in mcp-reqarg" id="mcp-reqarg-' + idx + '" data-idx="' + idx + '" spellcheck="false" placeholder="' + escHtml(a.placeholder || '') + '">', 'mcp-reqarg-' + idx);
      });
      f += '</div>';
      // remote field
      f += '<div id="mcp-remote" class="' + (isRemote ? '' : 'mcp-hidden') + '">';
      f += row('URL', '<input class="skills-create-name mcp-in" id="mcp-url" spellcheck="false" value="' + escHtml(entry.url || '') + '" placeholder="https://mcp.example.com/mcp">', 'mcp-url');
      f += '</div>';
      // Environment variables \u2014 rendered/refreshed by renderEnvBox() so the
      // shell-profile setup block tracks which vars are included.
      f += '<div id="mcp-envbox"></div>';
      // targets — default-check only the user's default agent so a single add
      // doesn't silently fan out to every installed CLI. Others are opt-in.
      f += '<div class="mcp-env-label">Add to agents</div>'
        + '<div class="mcp-targets-hint">Defaults to your default agent — check more to add this server to several at once.</div>'
        + '<div class="mcp-targets">';
      targets.forEach(function (t) {
        var note = !t.installed ? ' <span class="mcp-target-note">(not installed)</span>'
          : (!t.verified ? ' <span class="mcp-target-note">(unverified path)</span>' : '');
        f += '<label class="mcp-target"><input type="checkbox" class="mcp-target-cb" data-agent="' + escHtml(t.id) + '" data-project="' + (t.hasProjectScope ? '1' : '0') + '" data-cansecret="' + (t.canSecretRef ? '1' : '0') + '"' + (t.isDefault ? ' checked' : '') + '> ' + escHtml(t.name) + note + '</label>';
      });
      f += '</div>';
      f += '<div class="mcp-targets-hint mcp-hidden" id="mcp-secret-note">Greyed-out agents can\'t read secrets from the environment, so they\'re excluded for this server.</div>';
      // scope
      var anyProject = targets.some(function (t) { return t.hasProjectScope; });
      f += '<div class="mcp-env-label">Scope</div><div class="mcp-scope">'
        + '<label class="mcp-target"><input type="radio" name="mcp-scope" value="user" checked> User (applies everywhere)</label>'
        + '<label class="mcp-target"><input type="radio" name="mcp-scope" value="project"' + (anyProject ? '' : ' disabled') + '> This project' + (anyProject ? '' : ' <span class="mcp-target-note">(open a repo with a project-scoped agent)</span>') + '</label>'
        + '</div>';
      f += '<div class="skills-create-error mcp-form-error" id="mcp-error" role="alert" style="margin-left:0"></div>';
      f += '<div class="skills-create-actions"><button class="skills-create-go mcp-submit" type="button">Add server</button></div>';
      f += '</div>';
      return f;

      function row(label, control, id) {
        var forAttr = id ? ' for="' + id + '"' : '';
        return '<div class="mcp-field"><label' + forAttr + '>' + escHtml(label) + '</label><div class="mcp-control">' + control + '</div></div>';
      }
      function opt(val, label, cur) {
        return '<option value="' + val + '"' + (cur === val ? ' selected' : '') + '>' + escHtml(label) + '</option>';
      }
    }

    // Env-var section. Plain values are written inline; SECRETS (catalog
    // `secret:true`, or a custom row's "secret" toggle) are never stored \u2014 only
    // their name is recorded and each agent pulls the value from the environment.
    function renderEnvBox(entry) {
      entry = entry || {};
      var box = dialog.querySelector('#mcp-envbox');
      var typeSel = dialog.querySelector('#mcp-type');
      var remote = typeSel.value === 'http' || typeSel.value === 'sse';
      if (remote) {
        box.innerHTML = '<div class="mcp-env-label">Authentication</div>'
          + '<div class="mcp-note">Remote servers sign in from your agent on first use (OAuth) \u2014 no environment setup needed here.</div>';
        updateSecretTargets();
        return;
      }
      var reqEnv = entry.requiredEnv || [];
      var optEnv = entry.optionalEnv || [];
      var anySecret = reqEnv.concat(optEnv).some(function (e) { return e.secret; });
      var html = '<div class="mcp-env-label">Environment variables</div>';
      if (anySecret) {
        html += '<div class="mcp-note">Secrets are referenced from your environment, never stored. Set them where your agents can read them (e.g. ~/.zshenv).</div>';
      }
      html += '<div class="mcp-var-list">';
      reqEnv.forEach(function (e) { html += envRow(e, true); });
      optEnv.forEach(function (e) { html += envRow(e, false); });
      html += '<div id="mcp-custom-env"></div>';
      html += '<button class="skills-create-cancel mcp-add-env" type="button">+ Add variable</button>';
      html += '</div>';
      box.innerHTML = html;
      wireEnvBox();
      updateSecretTargets();

      function envRow(e, required) {
        var docs = entry.docsUrl ? ' <a class="mcp-docs-link" href="' + escHtml(entry.docsUrl) + '" target="_blank" rel="noreferrer">where to get this</a>' : '';
        if (e.secret) {
          return '<div class="mcp-field"><label>' + escHtml(e.label || e.key) + (required ? ' *' : '') + '</label>'
            + '<div class="mcp-control mcp-secret-ref" data-env-key="' + escHtml(e.key) + '">'
            + '<code class="mcp-envkey">' + escHtml(e.key) + '</code> <span class="mcp-var-label">referenced from your environment' + docs + '</span></div></div>';
        }
        return '<div class="mcp-field"><label>' + escHtml(e.label || e.key) + (required ? ' *' : '') + '</label>'
          + '<div class="mcp-control">'
          + '<input class="skills-create-name mcp-in mcp-env-fixed" type="text" autocomplete="off" aria-label="' + escHtml(e.label || e.key) + '" data-env-key="' + escHtml(e.key) + '"' + (required ? ' data-required="1"' : '') + ' spellcheck="false" placeholder="' + escHtml(e.placeholder || '') + '">'
          + '<span class="mcp-env-keyname">' + escHtml(e.key) + '</span></div></div>';
      }
    }

    // Split form input into literal values (`env`) and secret names to pull from
    // the environment (`secretRefs`). `missing` and `bad` are the offending inputs.
    function collectEnv() {
      var env = {};
      var secretRefs = [];
      var missing = null;
      var bad = null;
      dialog.querySelectorAll('.mcp-env-fixed').forEach(function (inp) {
        var v = inp.value.trim();
        if (v) env[inp.dataset.envKey] = v;
        else if (inp.dataset.required) missing = missing || inp;
      });
      dialog.querySelectorAll('.mcp-secret-ref').forEach(function (el) { secretRefs.push(el.dataset.envKey); });
      dialog.querySelectorAll('.mcp-custom-row').forEach(function (rowEl) {
        var kEl = rowEl.querySelector('.mcp-env-k');
        var k = kEl.value.trim();
        if (!k) return;
        if (!/^[A-Za-z0-9_]+$/.test(k)) { bad = bad || kEl; return; }
        if (rowEl.querySelector('.mcp-env-secret').checked) secretRefs.push(k);
        else env[k] = rowEl.querySelector('.mcp-env-v').value;
      });
      return { env: env, secretRefs: secretRefs, missing: missing, bad: bad };
    }

    function wireEnvBox() {
      var addBtn = dialog.querySelector('.mcp-add-env');
      if (!addBtn) return;
      var hostBox = dialog.querySelector('#mcp-custom-env');
      addBtn.addEventListener('click', function () {
        var rowEl = document.createElement('div');
        rowEl.className = 'mcp-field mcp-custom-row';
        rowEl.innerHTML = '<span aria-hidden="true"></span><div class="mcp-control mcp-custom-pair">'
          + '<input class="skills-create-name mcp-in mcp-env-k" spellcheck="false" placeholder="VAR_NAME">'
          + '<input class="skills-create-name mcp-in mcp-env-v" spellcheck="false" placeholder="value">'
          + '<label class="mcp-secret-toggle" title="Secret \u2014 referenced from your environment, never stored"><input type="checkbox" class="mcp-env-secret"> secret</label>'
          + '<button class="skills-create-cancel mcp-env-del" type="button" title="Remove">&times;</button>'
        + '</div>';
        var keyInput = rowEl.querySelector('.mcp-env-k');
        var valInput = rowEl.querySelector('.mcp-env-v');
        rowEl.querySelector('.mcp-env-secret').addEventListener('change', function () {
          valInput.classList.toggle('mcp-hidden', this.checked);
          updateSecretTargets();
        });
        rowEl.querySelector('.mcp-env-del').addEventListener('click', function () {
          var rows = Array.from(hostBox.querySelectorAll('.mcp-custom-row'));
          var at = rows.indexOf(rowEl);
          var next = rows[at + 1] || rows[at - 1];
          A11y.fieldError(keyInput, null);
          rowEl.remove();
          numberEnvRows();
          updateSecretTargets();
          (next ? next.querySelector('.mcp-env-k') : addBtn).focus();
        });
        hostBox.appendChild(rowEl);
        numberEnvRows();
        keyInput.focus();
      });

      // Placeholders aren't names, and every row's Remove would otherwise sound the same.
      function numberEnvRows() {
        hostBox.querySelectorAll('.mcp-custom-row').forEach(function (rowEl, i) {
          var n = i + 1;
          rowEl.querySelector('.mcp-env-k').setAttribute('aria-label', 'Variable name ' + n);
          rowEl.querySelector('.mcp-env-v').setAttribute('aria-label', 'Value ' + n);
          rowEl.querySelector('.mcp-env-secret').setAttribute('aria-label', 'Variable ' + n + ' is a secret');
          rowEl.querySelector('.mcp-env-del').setAttribute('aria-label', 'Remove variable ' + n);
        });
      }
    }

    // When the server needs a secret, disable agents that can't reference env
    // vars (Copilot/Cline/Antigravity) \u2014 we never store the secret for them.
    function updateSecretTargets() {
      var hasSecret = dialog.querySelectorAll('.mcp-secret-ref').length > 0
        || Array.prototype.some.call(dialog.querySelectorAll('.mcp-env-secret'), function (cb) { return cb.checked; });
      var noteEl = dialog.querySelector('#mcp-secret-note');
      if (noteEl) noteEl.classList.toggle('mcp-hidden', !hasSecret);
      dialog.querySelectorAll('.mcp-target-cb').forEach(function (cb) {
        if (cb.dataset.cansecret === '1') return;
        var label = cb.closest('.mcp-target');
        if (hasSecret) { cb.checked = false; cb.disabled = true; if (label) label.classList.add('mcp-target-disabled'); }
        else { cb.disabled = false; if (label) label.classList.remove('mcp-target-disabled'); }
      });
    }

    function wireForm(entry) {
      var typeSel = dialog.querySelector('#mcp-type');
      var stdioBox = dialog.querySelector('#mcp-stdio');
      var remoteBox = dialog.querySelector('#mcp-remote');
      typeSel.addEventListener('change', function () {
        var remote = typeSel.value === 'http' || typeSel.value === 'sse';
        stdioBox.classList.toggle('mcp-hidden', remote);
        remoteBox.classList.toggle('mcp-hidden', !remote);
        renderEnvBox(entry);
      });
      renderEnvBox(entry);
      dialog.querySelector('.mcp-submit').addEventListener('click', function () { submit(entry); });
    }

    // A field error is tied to and focuses its field; anything else goes to the form's alert and focuses `focusEl`.
    function fail(msg, field, focusEl) {
      var el = dialog.querySelector('#mcp-error');
      if (field) {
        if (el) el.textContent = '';
        A11y.fieldError(field, msg, field.closest('.mcp-field'));
        return;
      }
      if (el) el.textContent = msg;
      if (focusEl) focusEl.focus();
    }

    function submit(entry) {
      entry = entry || {};
      var nameEl = dialog.querySelector('#mcp-name');
      var name = nameEl.value.trim();
      var type = dialog.querySelector('#mcp-type').value;
      var remote = type === 'http' || type === 'sse';
      if (!name) return fail('A server name is required.', nameEl);
      if (!/^[\w.-]+$/.test(name)) return fail('Name may contain only letters, numbers, dot, dash, underscore.', nameEl);

      var server = { name: name, type: type };
      if (remote) {
        var urlEl = dialog.querySelector('#mcp-url');
        var url = urlEl.value.trim();
        if (!url) return fail('A URL is required for http/sse servers.', urlEl);
        server.url = url;
      } else {
        var commandEl = dialog.querySelector('#mcp-command');
        var command = commandEl.value.trim();
        if (!command) return fail('A command is required for stdio servers.', commandEl);
        server.command = command;
        var args = dialog.querySelector('#mcp-args').value.trim().split(/\s+/).filter(Boolean);
        var missingArg = null;
        dialog.querySelectorAll('.mcp-reqarg').forEach(function (inp) {
          var v = inp.value.trim();
          if (!v) missingArg = missingArg || inp;
          else args.push(v);
        });
        if (missingArg) return fail('Fill in all required arguments.', missingArg);
        server.args = args;
        var built = collectEnv();
        if (built.bad) return fail('Variable name \u201c' + built.bad.value.trim() + '\u201d may contain only letters, numbers, underscore.', built.bad);
        if (built.missing) return fail('Required variable \u201c' + built.missing.dataset.envKey + '\u201d is empty.', built.missing);
        if (Object.keys(built.env).length) server.env = built.env;
        if (built.secretRefs.length) server.secretRefs = built.secretRefs;
      }

      var scope = (dialog.querySelector('input[name="mcp-scope"]:checked') || {}).value || 'user';
      var chosen = [];
      dialog.querySelectorAll('.mcp-target-cb:checked').forEach(function (cb) {
        chosen.push({ id: cb.dataset.agent, hasProject: cb.dataset.project === '1' });
      });
      if (!chosen.length) return fail('Pick at least one agent to add this server to.', null, dialog.querySelector('.mcp-target-cb:not(:disabled)'));

      var writeTargets = chosen;
      var skipped = [];
      if (scope === 'project') {
        writeTargets = chosen.filter(function (t) { return t.hasProject; });
        skipped = chosen.filter(function (t) { return !t.hasProject; });
        if (!writeTargets.length) return fail('None of the selected agents support project scope here.', null, dialog.querySelector('input[name="mcp-scope"]:checked'));
      }

      fail('');
      var btn = dialog.querySelector('.mcp-submit');
      btn.disabled = true;
      btn.textContent = 'Adding\u2026';
      Promise.all(writeTargets.map(function (t) {
        return window.klaus.mcp.add(t.id, scope, server).then(function (r) { return { id: t.id, res: r }; });
      })).then(function (results) {
        var ok = results.filter(function (r) { return r.res && r.res.ok; });
        var errs = results.filter(function (r) { return !r.res || r.res.error; });
        if (ok.length && window.toast) {
          window.toast.success('Added ' + name + ' to ' + ok.length + ' agent' + (ok.length > 1 ? 's' : '')
            + (skipped.length ? ' (' + skipped.length + ' skipped \u2014 no project scope)' : ''));
        }
        if (errs.length) {
          btn.disabled = false;
          btn.textContent = 'Add server';
          fail('Failed for ' + errs.length + ' agent(s): ' + errs.map(function (e) { return (e.res && e.res.error) || e.id; }).join('; '), null, btn);
          return;
        }
        showList();
      });
    }
  }

  // ---- Plugins ----
  function showPlugins() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'skills-dialog';
    dialog.innerHTML =
      '<div class="skills-head">'
        + '<h2>Plugins</h2>'
        + '<button class="skills-close" type="button" title="Close" aria-label="Close">&times;</button>'
      + '</div>'
      + '<div class="skills-body" style="grid-template-columns:1fr">'
        + '<div class="skills-list-pane" style="border-right:none;">'
          + '<div class="skills-loading">Reading ~/.claude/plugins\u2026</div>'
        + '</div>'
      + '</div>';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    dialog.querySelector('.skills-close').addEventListener('click', function () { overlay.remove(); });
    var pane = dialog.querySelector('.skills-list-pane');

    window.klaus.skills.listPlugins().then(function (r) {
      var plugins = (r && r.plugins) || [];
      if (plugins.length === 0) {
        pane.innerHTML = '<div class="skills-empty">'
          + '<p>No plugins installed.</p>'
          + '<p class="skills-empty-hint">Install plugins via <code>claude plugin install</code>; they live in ~/.claude/plugins/.</p>'
        + '</div>';
        return;
      }
      pane.innerHTML =
        '<div class="skills-section-head">Installed <span class="skills-section-count">' + plugins.length + '</span></div>'
        + '<div class="skills-list">' + plugins.map(function (p) {
          return '<div class="skills-row" data-path="' + cssEscape(p.path) + '" title="' + escHtml(p.path) + '">'
            + '<div class="skills-row-main">'
              + '<span class="skills-row-name">' + escHtml(p.name) + '</span>'
              + (p.version ? '<span class="plugin-version">' + escHtml(p.version) + '</span>' : '')
              + (p.author ? '<span class="plugin-author">by ' + escHtml(p.author) + '</span>' : '')
            + '</div>'
            + (p.description ? '<div class="skills-row-desc">' + escHtml(p.description) + '</div>' : '')
            + (p.bundles.length ? '<div class="skills-row-desc">includes: ' + p.bundles.map(escHtml).join(', ') + '</div>' : '')
          + '</div>';
        }).join('') + '</div>';
      pane.querySelectorAll('.skills-row').forEach(function (row) {
        A11y.makeButton(row);
        row.addEventListener('click', function () { window.klaus.skills.openFile(row.dataset.path); });
      });
      A11y.arrowNav(pane, '.skills-row');
    });
  }

  // Quick slash-command launcher. Lists every discovered command/skill and, on
  // pick, types it into the active terminal. Enter runs it; ⌘/Ctrl+Enter (or
  // "Insert") just inserts it for editing.
  function showSlashLauncher() {
    var overlay = document.createElement('div');
    overlay.className = 'palette-overlay';
    var palette = document.createElement('div');
    palette.className = 'palette slash-launcher';
    palette.innerHTML =
      '<input type="text" class="palette-input" placeholder="Run a slash command…  (Enter runs, ⌘Enter inserts)" autocomplete="off" spellcheck="false" value="/" />'
      + '<div class="palette-list"><div class="skills-loading">Reading installed commands…</div></div>';
    overlay.appendChild(palette);
    document.body.appendChild(overlay);
    var input = palette.querySelector('.palette-input');
    var list = palette.querySelector('.palette-list');
    palette.setAttribute('aria-label', 'Run a slash command');
    A11y.combobox(input, list, { optionSelector: '.palette-item[data-i]', label: 'Slash commands' });

    function close() { overlay.remove(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });

    var all = [];
    var filtered = [];
    var sel = 0;
    var wasEmpty = false;

    function render() {
      var empty = filtered.length === 0;
      if (empty !== wasEmpty) {
        wasEmpty = empty;
        if (empty) A11y.announce('No matching commands');
      }
      if (empty) {
        list.innerHTML = '<div class="palette-item palette-empty" aria-hidden="true">No matching commands</div>';
        return;
      }
      list.innerHTML = filtered.map(function (c, i) {
        var cls = c.kind === 'user' ? 'skills-source-user' : c.kind === 'plugin' ? 'skills-source-plugin' : 'skills-source-project';
        return '<div class="palette-item' + (i === sel ? ' selected' : '') + '" data-i="' + i + '">'
          + '<span class="slash-cmd-name">' + escHtml(c.insert) + '</span>'
          + '<span class="skills-row-source ' + cls + '">' + escHtml(c.source) + '</span>'
          + (c.description ? '<div class="slash-cmd-desc">' + escHtml(c.description) + '</div>' : '')
        + '</div>';
      }).join('');
      list.querySelectorAll('.palette-item[data-i]').forEach(function (el) {
        el.addEventListener('click', function () { pick(filtered[+el.dataset.i], false); });
        el.addEventListener('mouseenter', function () { sel = +el.dataset.i; paint(); });
      });
    }
    function paint() {
      list.querySelectorAll('.palette-item').forEach(function (el, i) {
        el.classList.toggle('selected', i === sel);
        if (i === sel) el.scrollIntoView({ block: 'nearest' });
      });
    }
    function applyFilter() {
      var q = input.value.replace(/^\//, '').toLowerCase().trim();
      filtered = all.filter(function (c) {
        return !q || c.insert.toLowerCase().indexOf(q) !== -1
          || (c.description && c.description.toLowerCase().indexOf(q) !== -1);
      });
      sel = 0;
      render();
    }
    function pick(c, run) {
      if (!c) return;
      close();
      if (sendSlashToTerminal(c.insert, run) && !run && window.toast) window.toast.success('Inserted ' + c.insert);
    }

    input.addEventListener('input', applyFilter);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, filtered.length - 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(filtered[sel], !(e.metaKey || e.ctrlKey)); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });

    window.klaus.skills.listSkills().then(function (r) {
      // Commands are the typeable slash entries; include user-invocable skills
      // too since the CLI exposes those at `/` as well.
      var cmds = (r && r.commands) || [];
      var skills = ((r && r.skills) || []).filter(function (s) { return s.insert; });
      all = cmds.concat(skills);
      applyFilter();
      // Keep the caret after the leading "/".
      input.setSelectionRange(input.value.length, input.value.length);
    });
    setTimeout(function () { input.focus(); }, 50);
  }

  return {
    showAbout: showAbout,
    showLog: showLog,
    showSlashLauncher: showSlashLauncher,
    showHowToUse: showHowToUse,
    showLicenses: showLicenses,
    checkAndPromptDeps: checkAndPromptDeps,
    showRenameNotice: showRenameNotice,
    openFeedback: openFeedback,
    showSkills: showSkills,
    showMemory: showMemory,
    showShortcuts: showShortcuts,
    showMcpServers: showMcpServers,
    showPlugins: showPlugins,
    showGhAccounts: showGhAccounts,
    showGhLogin: showGhLogin,
    showBitbucketLogin: showBitbucketLogin,
    showAzureLogin: showAzureLogin,
  };
})();
