// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Function definitions (2/2) for the app entry module (window.App). Loaded
// BEFORE app.js so every App.fn exists when app.js runs its bootstrap. Pure
// definitions (no load-time execution); they read App state and other App.fns
// at call time, all of which the core sets up before invoking them.

window.App = window.App || {};

(function (App) {

  App.removeRepoRow = function(row) {
    App.additionalRepoRows = App.additionalRepoRows.filter(function (r) { return r !== row; });
    row.el.remove();
  };

  App.addRepoRow = function() {
    var row = { el: null, pathEl: null, baseEl: null, path: null, name: '', baseBranch: '', branchReq: 0 };
    var el = document.createElement('div');
    el.className = 'modal-multirepo-item';
    App.repoRowSeq = (App.repoRowSeq || 0) + 1;
    var pathId = 'mr-path-' + App.repoRowSeq;
    el.innerHTML =
      '<span class="modal-repo-path" id="' + pathId + '">No repo selected</span>' +
      '<select class="mr-base" hidden title="Base branch in this repo" aria-label="Base branch" aria-describedby="' + pathId + '"></select>' +
      '<button type="button" class="modal-input-btn mr-browse" title="Browse for a git repo">Browse</button>' +
      '<button type="button" class="modal-input-btn modal-recents-btn mr-recents" title="Projects &amp; discovered repos" aria-label="Projects and discovered repos" aria-expanded="false">▾</button>' +
      '<button type="button" class="modal-input-btn mr-remove" title="Remove this repo" aria-label="Remove this repo" aria-describedby="' + pathId + '">×</button>' +
      '<div class="modal-recents-list" hidden></div>';
    row.el = el;
    row.pathEl = el.querySelector('.modal-repo-path');
    row.baseEl = el.querySelector('.mr-base');
    row.baseEl.addEventListener('change', function () {
      row.baseBranch = row.baseEl.value;
    });

    el.querySelector('.mr-browse').addEventListener('click', async function () {
      var dir = await window.klaus.repo.browseDirectory();
      if (!dir) return;
      var added = await window.klaus.repo.addProject(dir);
      if (!added) return;
      App.setRepoRowPath(row, added.path);
    });

    el.querySelector('.mr-remove').addEventListener('click', function () {
      App.removeRepoRow(row);
    });

    App.bindRecentsDropdown(el.querySelector('.mr-recents'), el.querySelector('.modal-recents-list'), {
      loadItems: function () {
        var exclude = {};
        if (AppState.repoPath) exclude[AppState.repoPath] = true;
        App.additionalRepoRows.forEach(function (r) {
          if (r !== row && r.path) exclude[r.path] = true;
        });
        return App.buildRepoPickerSections(exclude);
      },
      onPick: function (p, info) {
        if (info && info.kind === 'github-clone') {
          var session = App.modalSession;
          var nameWithOwner = p.replace(/^gh:/, '');
          App.pendingRepoClones++;
          row.pathEl.textContent = 'Cloning ' + nameWithOwner + '…';
          App.cloneGithubPick(p, function (localPath) {
            App.pendingRepoClones = Math.max(0, App.pendingRepoClones - 1);
            if (session !== App.modalSession || !row.el.isConnected) return;
            App.setRepoRowPath(row, localPath);
          }, function () {
            App.pendingRepoClones = Math.max(0, App.pendingRepoClones - 1);
            if (session === App.modalSession && row.el.isConnected) App.setRepoRowPath(row, row.path);
          });
          return;
        }
        App.setRepoRowPath(row, p);
      },
      emptyText: 'No other repos found',
    });

    // Drag-and-drop parity with the source-repo row.
    ['dragenter', 'dragover'].forEach(function (evt) {
      el.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        el.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      el.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        el.classList.remove('drag-over');
      });
    });
    el.addEventListener('drop', async function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      var p = window.klaus.fs.getPathForFile(file);
      if (!p) return;
      var added = await window.klaus.repo.addProject(p);
      if (!added) return;
      App.setRepoRowPath(row, added.path);
    });

    App.additionalRepoRows.push(row);
    App.multiRepoRowsEl.appendChild(el);
  };

  App.showModal = function() {
    App.modalOverlay.style.display = 'flex';
    // Fresh discovery each time the modal opens so adopted repos / new
    // worktrees show up; cached within a single open across dropdown toggles.
    App.discoverReposCache = null;
    App.discoverWorktreesCache = null;
    App.recentGhReposCache = null;
    App.additionalRepoRows.slice().forEach(App.removeRepoRow);
    App.modalSession++;
    App.pendingRepoClones = 0;
    App.modalInput.value = '';
    if (App.devLoopAttachments) App.devLoopAttachments.clear();
    App.modalError.textContent = '';
    App.clearFieldFlags();
    App.modalCreate.disabled = false;
    App.populateExistingSessions();
    // Default to this window; pre-check "new window" once it's crowded
    // (3+ open tasks).
    var openTaskCount = AppState.tasks ? AppState.tasks.size : 0;
    App.windowSelector.style.display = '';
    App.openNewWindowCheck.checked = openTaskCount >= 3;
    App.activeTab = 'new';
    App.selectedMode = AppState.savedPrefs.defaultProvider || AppState.savedPrefs.defaultMode || 'claude';
    App.shellUserPicked = false; // reset: a fresh open hasn't deliberately picked an agent yet
    App.modalTabs.forEach(function (t) { t.classList.toggle('active', t.dataset.tab === 'new'); });
    App.tabContents.forEach(function (c) { c.classList.toggle('active', c.id === 'tab-new'); });
    App.shellOptions.forEach(function (b) { b.classList.toggle('active', b.dataset.shell === App.selectedMode); });
    App.syncCreateButtonLabel();
    App.selectedBaseBranch = '';
    App.baseBranchUserPicked = false;
    App.populateBaseBranchSelect();
    // Sync the source-repo display to whatever AppState says — buttons
    // and drag handlers were wired once at IIFE init.
    if (App.modalRepoPathEl) { App.modalRepoPathEl.textContent = AppState.repoPath || 'No repo selected'; App.modalRepoPathEl.title = AppState.repoPath || ''; }
    setTimeout(function () { App.modalInput.focus(); }, 50);
  };

  App.hideModal = function() {
    App.modalOverlay.style.display = 'none';
    App.modalInput.value = '';
    App.modalError.textContent = '';
  };


  // ---- Right-click context menu ----

  App.showContextMenu = function(x, y, id) {
    var task = App.tasks.get(id);
    if (!task) return;

    var items = [
      { label: 'Copy', shortcut: AppUtils.shortcutLabel('c'), action: function () {
        var sel = task.terminal.getSelection();
        if (sel) navigator.clipboard.writeText(sel);
      }},
      { label: 'Paste', shortcut: AppUtils.shortcutLabel('v'), action: function () {
        navigator.clipboard.readText().then(function (text) {
          if (text) window.klaus.terminal.write(id, text);
        });
      }},
      { sep: true },
      { label: 'Search', shortcut: AppUtils.shortcutLabel('f'), action: function () { SearchBar.open(id); }},
      { label: 'Clear', shortcut: AppUtils.clearShortcutLabel(), action: function () { task.terminal.clear(); }},
      { sep: true },
      { label: 'Zoom In', shortcut: AppUtils.shortcutLabel('Equal'), action: App.zoomIn },
      { label: 'Zoom Out', shortcut: AppUtils.shortcutLabel('Minus'), action: App.zoomOut },
      { label: 'Reset Zoom', shortcut: AppUtils.shortcutLabel('Digit0'), action: App.zoomReset },
      { sep: true },
      { label: 'Show Changes', action: function () {
        DiffPanel.show(task.worktreePath);
        PRPanel.setWorktree(task.worktreePath);
        App.btnDiff.classList.add('active');
      }},
      { label: 'Pop Out', action: async function () {
        await window.klaus.task.popOut(id);
      }},
      { label: 'Duplicate', action: async function () {
        var result = await window.klaus.task.duplicate(id);
        if (result && !result.error) {
          App.addTaskToUI(result);
          App.switchToTask(result.id);
        }
      }},
      { label: 'View File...', action: async function () {
        var answers = await AppUtils.promptDialog({
          title: 'View file',
          okLabel: 'Open',
          fields: [{ label: 'File path (relative to worktree)', required: true }],
        });
        if (answers) window.openFileViewer(task.worktreePath + '/' + answers[0], answers[0]);
      }},
      { sep: true },
      { label: 'Notify When Idle', checked: task.notifyEnabled !== false, action: async function () {
        var newVal = task.notifyEnabled === false;
        task.notifyEnabled = newVal;
        await window.klaus.task.setNotifyEnabled(id, newVal, 'idle');
      }},
      { label: 'Notify on CI Pass/Fail', checked: task.notifyCIEnabled !== false, action: async function () {
        var newVal = task.notifyCIEnabled === false;
        task.notifyCIEnabled = newVal;
        await window.klaus.task.setNotifyEnabled(id, newVal, 'ci');
      }},
      { label: 'Export Transcript', action: async function () {
        var result = await window.klaus.task.exportTranscript(id);
        if (result.canceled || result.error) return;
        var buf = task.terminal.buffer.active;
        var lines = [];
        for (var i = 0; i < buf.length; i++) {
          var line = buf.getLine(i);
          if (line) lines.push(line.translateToString(true));
        }
        await window.klaus.task.writeTranscript(id, lines.join('\n'));
      }},
    ];

    if (!task.alive) {
      items.push({ sep: true });
      var restartAgent = (task.mode && task.mode !== 'shell') ? task.mode : App.defaultAgent();
      items.push({ label: 'Restart ' + AppUtils.modeDisplayName(restartAgent), action: async function () {
        // restart-task respawns the task's original agent (consent/model/guard
        // handled in main) — not hardcoded to Claude.
        await window.klaus.task.restart(id);
        task.mode = restartAgent;
        App.updateSidebarMode(id, restartAgent);
        var resumeBtn = App.taskList.querySelector('.task-item[data-id="' + id + '"] .sidebar-resume-btn');
        if (resumeBtn) resumeBtn.remove();
      }});
    }

    ContextMenu.show(x, y, items);
  };

  // ---- Command Palette (A3) ----

  App.defaultAgent = function() {
    return (AppState.savedPrefs && (AppState.savedPrefs.defaultProvider || AppState.savedPrefs.defaultMode)) || 'claude';
  };

  App.openFolderAsTask = async function(mode) {
    mode = mode || App.defaultAgent();
    var dir = await window.pickDirectoryPopup({
      title: 'Open Folder or File in ' + AppUtils.modeDisplayName(mode),
      recentsKind: 'folders',
      allowFiles: true,
    });
    if (!dir) return;
    var result = await window.klaus.task.openFolder(dir, mode);
    if (!result || result.cancelled) return;
    if (result.error) {
      window.toast.error(result.error);
      return;
    }
    if (result.warning) window.toast.warn(result.warning);
    App.addTaskToUI(result);
    App.switchToTask(result.id);
    if (result.openFile && window.openFileViewer) {
      window.openFileViewer(result.openFile, result.openFile.split('/').pop());
    }
  };

  App.buildPaletteCommands = function() {
    var commands = [
      { label: 'New Task', action: function () { App.showModal(); } },
      { label: 'Open Folder or File…', action: function () { App.openFolderAsTask(App.defaultAgent()); } },
    ];
    // One "Open Folder or File in <Agent>…" entry per supported AI CLI, plus Shell.
    ((window.klaus.ui && window.klaus.ui.providers) || []).forEach(function (p) {
      commands.push({ label: 'Open Folder or File in ' + p.displayName + '…', action: function () { App.openFolderAsTask(p.id); } });
    });
    commands.push({ label: 'Open Folder or File in Shell…', action: function () { App.openFolderAsTask('shell'); } });
    commands.push.apply(commands, [
      { label: 'Toggle Diff Panel', action: function () { App.btnDiff.click(); } },
      { label: 'Reopen Closed Tab', action: function () { App.reopenClosedTask(); } },
      { label: 'Change Theme', action: function () { App.showThemePicker(); } },
      { label: 'Preferences', action: function () { window.klaus.ui.openPreferences(); } },
      { label: 'New Window', action: function () { window.klaus.ui.newWindow(); } },
      { label: 'Zoom In', action: App.zoomIn },
      { label: 'Zoom Out', action: App.zoomOut },
      { label: 'Reset Zoom', action: App.zoomReset },
    ]);

    if (AppState.activeTaskId) {
      var task = App.tasks.get(AppState.activeTaskId);
      if (task) {
        commands.push({ label: 'Run Full Dev Loop (Rest of the Owl)…', action: function () { window.ActionModal.run(AppState.activeTaskId, 'rest-of-the-owl'); } });
        commands.push({ label: 'Grant Agent Permissions…', action: function () { window.ActionModal.run(AppState.activeTaskId, 'grant-permissions'); } });
        commands.push({ label: 'Plan a Task…', action: function () { window.ActionModal.run(AppState.activeTaskId, 'plan'); } });
        commands.push({ label: 'Debug an Issue…', action: function () { window.ActionModal.run(AppState.activeTaskId, 'debug'); } });
        commands.push({ label: 'Review Changes…', action: function () { window.ActionModal.run(AppState.activeTaskId, 'review'); } });
        // The Dev Loop tab only exists once a loop has started, so there's nothing to show before that.
        if (task.devLoop) commands.push({ label: 'Show Dev Loop Progress', action: function () { DiffPanel.show(task.worktreePath); if (window.DevLoopPanel) window.DevLoopPanel.switchDiffTabToDevLoop(); } });
        commands.push({ label: 'Search in Terminal', action: function () { SearchBar.open(AppState.activeTaskId); } });
        commands.push({ label: 'Clear Terminal', action: function () { task.terminal.clear(); } });
        // The terminal in front: the open sub-terminal when there is one, else the agent's.
        var shown = function () {
          var sub = task.activeSubId != null && (task.subTerminals || []).find(function (s) { return s.subId === task.activeSubId; });
          return (sub && sub.terminal) || task.terminal;
        };
        commands.push({ label: 'Scroll to Bottom', action: function () { shown().scrollToBottom(); } });
        commands.push({ label: 'Scroll to Top', action: function () { shown().scrollToTop(); } });
        commands.push({ label: 'Scroll Up', action: function () { shown().scrollPages(-1); } });
        commands.push({ label: 'Scroll Down', action: function () { shown().scrollPages(1); } });
        commands.push({ label: 'Show Changes', action: function () { DiffPanel.show(task.worktreePath); App.btnDiff.classList.add('active'); } });
        [['pr', 'Show Pull Request Panel'], ['plan', 'Show Plan'], ['files', 'Show Files'],
          ['history', 'Show History'], ['notes', 'Show Session Notes']].forEach(function (tab) {
          commands.push({ label: tab[1], action: function () {
            App.btnDiff.classList.add('active');
            // show() is async and resets the panel on first open, so switch tabs after it settles.
            Promise.resolve(DiffPanel.show(task.worktreePath)).then(function () {
              var btn = document.querySelector('#diff-tabs .diff-tab[data-tab="' + tab[0] + '"]');
              if (btn) btn.click();
            }).catch(function (err) {
              window.toast.error('Could not open the panel: ' + ((err && err.message) || String(err)));
            });
          }});
        });
        commands.push({ label: 'Pop Out', action: function () { window.klaus.task.popOut(AppState.activeTaskId); } });
        commands.push({ label: 'Kill Task', action: function () {
          var id = AppState.activeTaskId;
          window.klaus.task.kill(id).then(function (res) {
            if (res && res.reopen) App.rememberClosedTask(res.reopen);
            App.removeTaskFromUI(id);
          });
        } });
        if (!task.alive) {
          var paletteAgent = (task.mode && task.mode !== 'shell') ? task.mode : App.defaultAgent();
          commands.push({ label: 'Restart ' + AppUtils.modeDisplayName(paletteAgent), action: function () {
            // Respawn the task's original agent via main (not hardcoded Claude).
            window.klaus.task.restart(AppState.activeTaskId).then(function () {
              task.mode = paletteAgent;
              App.updateSidebarMode(AppState.activeTaskId, paletteAgent);
            });
          }});
        }
      }
    }

    App.tasks.forEach(function (t, id) {
      if (id !== AppState.activeTaskId) {
        commands.push({ label: 'Switch to: ' + t.name, action: function () { App.switchToTask(id); } });
      }
    });

    commands.push({ label: 'Run Full Dev Loop (Rest of the Owl)…', action: function () {
      if (AppState.activeTaskId && window.ActionModal) {
        window.ActionModal.run(AppState.activeTaskId, 'rest-of-the-owl');
      } else {
        document.getElementById('card-dev-loop').click();
      }
    }});
    commands.push({ label: 'Review Pull Request / Merge Request…', action: function () { App.showPrPicker(); } });
    if (window.AgentsPanel) commands.push({ label: 'Show Active Agents', action: function () { window.AgentsPanel.show(); } });
    if (window.Voice && window.Voice.isEnabled()) {
      commands.push({ label: 'Voice: What Can I Say?', action: function () { window.Voice.showHelp(); } });
      commands.push({ label: 'Voice: Choose Microphone…', action: function () { window.Voice.chooseMic(); } });
    }
    if (App.prReviewMounted) {
      commands.push({ label: 'Run AI Review', action: function () { window.Voice.reportAiReview(window.PrReview.runAiReviewNow()); } });
    }
    commands.push({ label: 'Preferences\u2026', action: function () { window.klaus.ui.openPreferences(); } });
    commands.push({ label: 'How to use Maussian', action: function () { Dialogs.showHowToUse(); } });
    commands.push({ label: 'Keyboard shortcuts', action: function () { Dialogs.showShortcuts(); } });
    commands.push({ label: 'Run Slash Command…', action: function () { Dialogs.showSlashLauncher(); } });
    commands.push({ label: 'Skills & Commands', action: function () { Dialogs.showSkills(); } });
    commands.push({ label: 'Memory (CLAUDE.md)', action: function () { Dialogs.showMemory(); } });
    commands.push({ label: 'MCP Servers', action: function () { Dialogs.showMcpServers(); } });
    commands.push({ label: 'Plugins', action: function () { Dialogs.showPlugins(); } });
    commands.push({ label: 'Git accounts (GitHub, GitLab, Bitbucket & Azure DevOps)', action: function () { Dialogs.showGhAccounts(); } });
    commands.push({ label: 'Check dependencies…', action: function () { Dialogs.checkAndPromptDeps({ force: true }); } });
    commands.push({ label: 'View Logs', action: App.showLogViewer });
    commands.push({ label: 'Add Maussian review to GitHub\u2026', action: function () { window.klaus.gh.openExternal('https://github.com/apps/klaussy-review'); } });
    commands.push({ label: 'Send feedback\u2026', action: function () { Dialogs.openFeedback(); } });
    commands.push({ label: 'About Maussian', action: App.showAboutDialog });

    return commands;
  };

  App.showCommandPalette = function() {
    CommandPalette.show(App.buildPaletteCommands());
  };

  // Cmd+K is overloaded: globally it opens the command palette, but inside a
  // Monaco editor it starts inline-edit (K3). Monaco's addCommand requires
  // the editor to have text focus; if the user clicked the tab bar or anywhere
  // in the file viewer that isn't the text area, focus is lost and pressing
  // Cmd+K here would hijack to the palette. So we route directly to inline-edit
  // whenever the Monaco editor exists — via its hasTextFocus() (best signal)
  // OR by inspecting the target/active element for a .monaco-editor ancestor.
  App.shouldInlineEdit = function(e) {
    var target = e && e.target;
    if (target && target.closest && target.closest('.monaco-editor')) return true;
    var active = document.activeElement;
    if (active && active.closest && active.closest('.monaco-editor')) return true;
    var ed = window.FileBrowser && window.FileBrowser.getActiveEditor
      && window.FileBrowser.getActiveEditor();
    if (ed && ed.hasTextFocus && ed.hasTextFocus()) return true;
    return false;
  };

  App.enterPrReviewMode = function() {
    if (App.prReviewMounted) return;
    // Hide the worktree-centric layout. Diff panel gets set aside too — the
    // review has its own diff view and shouldn't compete for the right rail.
    App.terminalArea.style.display = 'none';
    if (App.diffPanelEl) App.diffPanelEl.dataset.prevDisplay = App.diffPanelEl.style.display || '';
    if (App.diffPanelEl) App.diffPanelEl.style.display = 'none';
    if (App.diffReveal) App.diffReveal.style.display = 'none';
    App.prReviewRoot.style.display = '';
    App.prReviewRoot.setAttribute('role', 'main');
    window.PrReview.mount({ host: App.prReviewRoot, isPopout: false });
    App.prReviewMounted = true;
  };

  App.exitPrReviewMode = function() {
    if (!App.prReviewMounted) return;
    window.PrReview.unmount();
    App.prReviewRoot.style.display = 'none';
    App.prReviewRoot.setAttribute('role', 'region');
    App.terminalArea.style.display = '';
    if (App.diffPanelEl) App.diffPanelEl.style.display = App.diffPanelEl.dataset.prevDisplay || '';
    if (App.diffReveal) App.diffReveal.style.display = '';
    App.prReviewMounted = false;
  };

  var PICKER_CONNECT_STYLE = 'padding: 4px 10px; border: 1px solid var(--border); border-radius: 4px; background: transparent; color: var(--text); font-size: 11px; cursor: pointer;';

  App.showPrPicker = async function() {
    var overlay = document.createElement('div');
    overlay.className = 'pr-picker-overlay';
    overlay.innerHTML =
      '<div class="pr-picker">'
        + '<h2 class="pr-picker-header">Review a Pull Request or Merge Request</h2>'
        + '<div class="pr-picker-account-row">'
          + '<label class="pr-picker-account-label" for="pr-picker-account">Account:</label>'
          + '<select class="pr-picker-account" id="pr-picker-account"><option>Loading…</option></select>'
          + '<button type="button" class="pr-picker-connect pr-picker-signin" style="' + PICKER_CONNECT_STYLE + '" hidden></button>'
          + '<span class="pr-picker-connect-row" style="display: inline-flex; flex-wrap: wrap; gap: 6px;"></span>'
          + '<span class="pr-picker-account-hint" aria-live="polite"></span>'
        + '</div>'
        + '<div class="pr-picker-url-row">'
          + '<input type="text" class="pr-picker-url" aria-label="Pull request or merge request URL" placeholder="Paste a GitHub, GitLab, Bitbucket or Azure DevOps PR URL" />'
          + '<button class="pr-picker-start" type="button" disabled>Start review</button>'
        + '</div>'
        + '<div class="pr-picker-search-row">'
          + '<input type="text" class="pr-picker-search" aria-label="Search loaded pull requests" placeholder="Search loaded PRs/MRs by title, number, author or repo…' + '" autocomplete="off" spellcheck="false" />'
        + '</div>'
        + '<div class="pr-picker-recent"></div>'
        + '<div class="pr-picker-list"><div class="pr-picker-loading">Loading open PRs\u2026</div></div>'
        + '<div class="pr-picker-authored"></div>'
        + '<div class="pr-picker-no-matches" role="status" hidden>No loaded PRs match your search.</div>'
        + '<div class="pr-picker-footer"><button class="pr-picker-cancel">Cancel</button></div>'
      + '</div>';
    document.body.appendChild(overlay);

    function close() { overlay.remove(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelector('.pr-picker-cancel').addEventListener('click', close);

    var urlInput = overlay.querySelector('.pr-picker-url');
    var startBtn = overlay.querySelector('.pr-picker-start');
    urlInput.focus();
    var ROW = '.pr-picker-item[data-url]';
    A11y.arrowNav(overlay, ROW);
    overlay.querySelector('.pr-picker-search').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown') return;
      var first = Array.from(overlay.querySelectorAll(ROW)).find(function (r) { return r.offsetParent; });
      if (first) { e.preventDefault(); first.focus(); }
    });

    var accountSelect = overlay.querySelector('.pr-picker-account');
    var connectRow = overlay.querySelector('.pr-picker-connect-row');
    var signInBtn = overlay.querySelector('.pr-picker-signin');
    var accountHint = overlay.querySelector('.pr-picker-account-hint');
    var recentEl = overlay.querySelector('.pr-picker-recent');
    var listEl = overlay.querySelector('.pr-picker-list');
    var authoredEl = overlay.querySelector('.pr-picker-authored');
    var searchEl = overlay.querySelector('.pr-picker-search');
    var noMatchesEl = overlay.querySelector('.pr-picker-no-matches');

    // Row text carries number, title, author and repo, so one fuzzy match covers them; empty headers hide.
    function applyPrFilter() {
      var q = (searchEl.value || '').trim().toLowerCase();
      // A bare number picks that PR exactly, so 103 doesn't also show #1030.
      var num = /^#?(\d+)$/.exec(q);
      var anyVisible = false;
      [recentEl, listEl, authoredEl].forEach(function (container) {
        if (!container) return;
        container.querySelectorAll('.pr-picker-item').forEach(function (item) {
          var numEl = item.querySelector('.pr-picker-num');
          var match = !q || (num
            ? !!numEl && numEl.textContent.trim() === '#' + num[1]
            : AppUtils.fuzzyMatch(q, item.textContent));
          item.style.display = match ? '' : 'none';
          if (match) anyVisible = true;
        });
        // Per-repo subheadings inside the grouped list.
        container.querySelectorAll('.pr-picker-repo').forEach(function (label) {
          var n = label.nextElementSibling, vis = false;
          while (n && !n.classList.contains('pr-picker-repo') && !n.classList.contains('pr-picker-section-head')) {
            if (n.classList.contains('pr-picker-item') && n.style.display !== 'none') { vis = true; break; }
            n = n.nextElementSibling;
          }
          label.style.display = vis ? '' : 'none';
        });
        // Section heading ("Recently reviewed" etc.) hides when its section has
        // no surviving rows.
        var head = container.querySelector('.pr-picker-section-head');
        if (head) {
          var hasVisible = Array.prototype.some.call(
            container.querySelectorAll('.pr-picker-item'),
            function (it) { return it.style.display !== 'none'; });
          head.style.display = (!q || hasVisible) ? '' : 'none';
        }
      });
      // Only call out "no matches" once the user has actually typed something.
      noMatchesEl.hidden = !q || anyVisible;
    }

    searchEl.addEventListener('input', applyPrFilter);
    // Sections fill in asynchronously and re-render on account switch; re-apply
    // the active filter whenever their contents change. Watching childList only
    // (not attributes) means our own display toggles don't retrigger this.
    var filterObserver = new MutationObserver(applyPrFilter);
    [recentEl, listEl, authoredEl].forEach(function (el) {
      filterObserver.observe(el, { childList: true, subtree: true });
    });
    // The account the picker is browsing as. Lists run under this account's
    // token (no global switch); only opening a review (pr.load) switches the
    // global active account. Defaults to whatever gh account is active.
    var selectedAccount = null;

    function updateStartEnabled() { startBtn.disabled = !urlInput.value.trim(); }
    urlInput.addEventListener('input', function () {
      updateStartEnabled();
      var url = urlInput.value.trim();
      var parsed = parsePrUrl(url);
      if (parsed && parsed.forge === 'gitlab' && (!accountSelect || !accountSelect.querySelector('option[value^="gitlab:"]'))) {
        accountHint.textContent = 'GitLab MR detected. Run "glab auth login" to sign in (or "brew install glab").';
        accountHint.classList.remove('pr-picker-account-hint-error');
      } else if (parsed && parsed.forge === 'bitbucket' && (!accountSelect || !accountSelect.querySelector('option[value^="bitbucket:"]'))) {
        accountHint.textContent = 'Bitbucket PR detected. Connect a Bitbucket App Password in Git Accounts or set $BITBUCKET_TOKEN.';
        accountHint.classList.remove('pr-picker-account-hint-error');
      } else if (parsed && parsed.forge === 'azure') {
        accountHint.classList.remove('pr-picker-account-hint-error');
        accountHint.textContent = '';
        window.klaus.pr.parseUrl(url).then(function (full) {
          if (urlInput.value.trim() !== url) return;
          if (!full || full.forge !== 'azure') {
            accountHint.textContent = 'That doesn\u2019t look like a full Azure DevOps pull request URL.';
            return;
          }
          var az = azureAccountForUrl(full);
          if (az) {
            selectedAccount = az.id;
            if (accountSelect) accountSelect.value = az.id;
            accountHint.textContent = 'Azure DevOps PR detected. Will use ' + az.user + ' (' + azureCollectionName(az) + ').';
          } else {
            accountHint.textContent = 'Azure DevOps PR detected. Connect an Azure DevOps account, or set AZURE_DEVOPS_EXT_PAT.';
          }
        }, function (err) {
          console.error('[pr-picker] parsing the Azure DevOps URL failed:', err);
          if (urlInput.value.trim() === url) accountHint.textContent = 'Azure DevOps PR detected.';
        });
      } else {
        accountHint.textContent = '';
      }
    });

    // Azure DevOps accounts from the last populateAccountSelect, for matching a pasted URL.
    var azureAccounts = [];

    // "contoso" for an org on dev.azure.com, the host for a Server collection.
    function azureCollectionName(a) {
      if (a.host === 'dev.azure.com') return a.collectionUrl ? a.collectionUrl.replace(/\/+$/, '').split('/').pop() : a.collectionPath;
      return a.host;
    }

    // The saved account for the URL's organization or collection (as main parsed it): the active one, else any.
    function azureAccountForUrl(parsed) {
      var hits = azureAccounts.filter(function (a) {
        return !a.needsReentry && a.collectionPath === parsed.collectionPath && a.host === parsed.host;
      });
      return hits.filter(function (a) { return a.active; })[0] || hits[0] || null;
    }

    // Parse {owner, repo, number, forge} from a PR or MR URL for autodetect.
    function parsePrUrl(s) {
      if (!s) return null;
      // Azure DevOps first: its "/_git/{repo}/pullrequest/{id}" path fits no other forge's pattern.
      // The collection comes from main (pr.parseUrl), so the two never disagree about it.
      var az = s.match(/\/_git\/[^/?#]+\/pullrequest\/(\d+)/i);
      if (az) return { forge: 'azure', number: parseInt(az[1], 10) };
      var gh = s.match(/https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
      if (gh) return { forge: 'github', owner: gh[1], repo: gh[2].replace(/\.git$/, ''), number: parseInt(gh[3], 10) };
      var gl = s.match(/https?:\/\/[^/]+\/(.+?)(?:\/-)?\/merge_requests\/(\d+)/);
      if (gl) return { forge: 'gitlab', projectPath: gl[1].replace(/^\//, ''), number: parseInt(gl[2], 10) };
      var bb = s.match(/https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)/);
      if (bb) return { forge: 'bitbucket', projectPath: bb[1] + '/' + bb[2].replace(/\.git$/, ''), owner: bb[1], repo: bb[2].replace(/\.git$/, ''), number: parseInt(bb[3], 10) };
      return null;
    }

    // Pick the account to open a pasted URL under: if a different logged-in
    // account can see the repo, target that one. Does NOT switch the global
    // account — pr.load switches (and restores on close).
    async function ensureAccountCanSeeUrl(url) {
      var parsed = parsePrUrl(url);
      if (!parsed) return;
      if (parsed.forge === 'github') {
        var det = await window.klaus.gh.detectAccountForRepo(parsed.owner, parsed.repo, parsed.number);
        if (!det || det.error || !det.username) return;
        selectedAccount = 'github:' + det.username;
        accountHint.textContent = 'Will use ' + det.username;
        accountHint.classList.remove('pr-picker-account-hint-error');
        if (accountSelect) accountSelect.value = selectedAccount;
      }
    }

    // One PR load at a time; a second Enter while loading is ignored.
    var prLoading = false;
    async function loadPr(url, label) {
      prLoading = true;
      A11y.announce('Loading ' + label + '…');
      var result;
      try {
        result = await window.klaus.pr.load({ url: url, account: selectedAccount });
      } catch (err) {
        result = { error: (err && err.message) || String(err) };
      }
      prLoading = false;
      return result;
    }

    async function startFromUrl() {
      var url = urlInput.value.trim();
      if (!url || prLoading) return;
      prLoading = true;
      urlInput.readOnly = true;
      startBtn.setAttribute('aria-disabled', 'true');
      startBtn.setAttribute('aria-busy', 'true');
      startBtn.textContent = 'Loading…';
      try { await ensureAccountCanSeeUrl(url); } catch (_) {}
      var parsedUrl = parsePrUrl(url);
      if (parsedUrl && parsedUrl.forge === 'azure') {
        startBtn.textContent = 'Preparing diff…';
        A11y.announce('Preparing the diff. The first load clones the repo, so it can take a minute.');
      }
      var result = await loadPr(url, parsedUrl ? (parsedUrl.forge === 'gitlab' ? 'MR !' : 'PR #') + parsedUrl.number : 'pull request');
      if (result.error) {
        urlInput.readOnly = false;
        startBtn.removeAttribute('aria-disabled');
        startBtn.removeAttribute('aria-busy');
        startBtn.textContent = 'Start review';
        updateStartEnabled();
        if (result.errorSummary) {
          accountHint.textContent = result.errorSummary;
          accountHint.classList.add('pr-picker-account-hint-error');
          window.toast.error(result.errorSummary + (result.errorFix ? '\n\n' + result.errorFix : ''));
        } else {
          window.toast.error('Failed to load PR/MR:\n' + result.error);
        }
        return;
      }
      close();
    }

    urlInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); startFromUrl(); }
    });
    startBtn.addEventListener('click', startFromUrl);

    async function populateAccountSelect() {
      var ghRes = null, glabRes = null, bbRes = null, azRes = null;
      try { ghRes = await window.klaus.gh.listAccounts(); } catch (_) {}
      try { if (window.klaus.glab) glabRes = await window.klaus.glab.listAccounts(); } catch (_) {}
      try { if (window.klaus.bitbucket) bbRes = await window.klaus.bitbucket.listAccounts(); } catch (_) {}
      try {
        if (window.klaus.azure) azRes = await window.klaus.azure.listAccounts();
      } catch (err) {
        console.error('[pr-picker] reading Azure DevOps accounts failed:', err);
        accountHint.textContent = 'Couldn\u2019t read Azure DevOps accounts: ' + ((err && err.message) || err);
        accountHint.classList.add('pr-picker-account-hint-error');
      }

      var ghAccounts = (ghRes && ghRes.accounts) || [];
      var glabAccounts = (glabRes && glabRes.accounts) || [];
      var bbAccounts = (bbRes && bbRes.accounts) || [];
      azureAccounts = (azRes && azRes.accounts) || [];

      var allAccounts = [];
      ghAccounts.forEach(function (a) {
        allAccounts.push({
          id: 'github:' + a.username,
          username: a.username,
          forge: 'github',
          host: 'github.com',
          active: a.active,
          valid: a.valid,
          outage: a.outage,
          label: (glabAccounts.length > 0 || bbAccounts.length > 0 || azureAccounts.length > 0 ? 'GitHub: ' : '') + a.username,
        });
      });
      glabAccounts.forEach(function (a) {
        var hostLabel = a.hostname && a.hostname !== 'gitlab.com' ? ' (' + a.hostname + ')' : '';
        allAccounts.push({
          id: 'gitlab:' + (a.hostname || 'gitlab.com') + ':' + a.username,
          username: a.username,
          forge: 'gitlab',
          host: a.hostname || 'gitlab.com',
          active: a.active,
          valid: a.valid,
          label: 'GitLab' + hostLabel + ': ' + a.username,
        });
      });
      bbAccounts.forEach(function (a) {
        var hostLabel = a.hostname && a.hostname !== 'bitbucket.org' ? ' (' + a.hostname + ')' : '';
        allAccounts.push({
          id: 'bitbucket:' + (a.hostname || 'bitbucket.org') + ':' + a.username,
          username: a.username,
          forge: 'bitbucket',
          host: a.hostname || 'bitbucket.org',
          active: a.active,
          valid: a.valid,
          label: 'Bitbucket' + hostLabel + ': ' + a.username,
        });
      });

      azureAccounts.forEach(function (a) {
        allAccounts.push({
          id: a.id,
          username: a.user,
          forge: 'azure',
          host: a.host,
          active: a.active,
          valid: !a.needsReentry,
          label: 'Azure DevOps (' + azureCollectionName(a) + '): ' + a.user,
        });
      });

      renderConnectButtons(ghAccounts.length === 0, glabAccounts.length === 0, bbAccounts.length === 0, azureAccounts.length === 0);
      var accountLabel = overlay.querySelector('.pr-picker-account-label');
      if (allAccounts.length === 0) {
        var row = overlay.querySelector('.pr-picker-account-row');
        if (row && !connectRow.children.length) row.style.display = 'none';
        accountSelect.hidden = true;
        accountLabel.hidden = true;
        return;
      }
      accountSelect.hidden = false;
      accountLabel.hidden = false;

      var options = allAccounts.map(function (a) {
        var sel = (a.id === selectedAccount || a.username === selectedAccount) ? ' selected' : '';
        var suffix = a.active ? ' (active)' : '';
        if (a.valid === false) suffix = ' (needs sign-in)';
        else if (a.outage) suffix += ' (degraded)';
        return '<option value="' + AppUtils.escAttr(a.id) + '"' + sel + ' data-valid="' + (a.valid === false ? 'false' : 'true') + '">'
          + AppUtils.escHtml(a.label) + suffix
          + '</option>';
      });

      accountSelect.innerHTML = options.join('');
    }

    function renderPrPickerItem(it, defaultRepo) {
      var url = it.url || '';
      var forge = 'GitHub';
      var repo = it.repo || defaultRepo || '';
      var author = it.author || '';
      if (author && typeof author === 'object') {
        author = author.login || author.name || author.username || '';
      }
      if (!author && it.authorLogin) author = it.authorLogin;
      if (!author && selectedAccount && !selectedAccount.startsWith('__')) {
        author = selectedAccount.split('@')[0];
      }

      if (url) {
        var azM = url.match(/\/_git\/([^/?#]+)\/pullrequest\/\d+/i);
        if (azM) {
          forge = 'Azure DevOps';
          if (!repo) repo = decodeURIComponent(azM[1]);
        } else if (/gitlab/i.test(url) || /merge_requests/i.test(url)) {
          forge = 'GitLab';
          var glM = url.match(/https?:\/\/[^/]+\/(.+?)\/(?:-\/)?merge_requests\/\d+/i);
          if (glM && !repo) repo = glM[1];
        } else if (/bitbucket/i.test(url) || /pull-requests/i.test(url)) {
          forge = 'Bitbucket';
          var bbM = url.match(/https?:\/\/[^/]+\/([^/]+\/[^/]+?)\/pull-requests\/\d+/i);
          if (bbM && !repo) repo = bbM[1];
        } else {
          forge = 'GitHub';
          var ghM = url.match(/https?:\/\/[^/]+\/([^/]+\/[^/]+?)\/pull\/\d+/i);
          if (ghM && !repo) repo = ghM[1];
        }
      }

      if (!repo && it.repository) {
        repo = it.repository.nameWithOwner || it.repository.name || '';
      }

      var repoName = repo.includes('/') ? repo.split('/').pop() : repo;
      var stateLabel = it.isDraft ? 'draft' : (it.state || 'open').toLowerCase();
      var forgeClass = 'pr-forge-' + (forge === 'Azure DevOps' ? 'azure' : forge.toLowerCase());

      return '<div class="pr-picker-item" role="button" tabindex="0" data-url="' + AppUtils.escAttr(url) + '">'
        + '<span class="pr-picker-num">#' + AppUtils.escHtml(it.number) + '</span>'
        + '<span class="pr-picker-title" title="' + AppUtils.escAttr(it.title || '') + '">' + AppUtils.escHtml(it.title || '') + '</span>'
        + (repoName ? '<span class="pr-picker-repo-tag" title="' + AppUtils.escAttr(repo) + '">' + AppUtils.escHtml(repoName) + '</span>' : '')
        + '<span class="pr-picker-forge ' + AppUtils.escAttr(forgeClass) + '">' + AppUtils.escHtml(forge) + '</span>'
        + (author ? '<span class="pr-picker-author" title="' + AppUtils.escAttr(author) + '">' + AppUtils.escHtml(author) + '</span>' : '')
        + '<span class="pr-picker-state pr-state-' + AppUtils.escAttr(stateLabel) + '">' + AppUtils.escHtml(stateLabel) + '</span>'
      + '</div>';
    }

    async function openRow(row, detectAccount) {
      if (prLoading) return;
      prLoading = true;
      row.setAttribute('aria-disabled', 'true');
      row.setAttribute('aria-busy', 'true');
      row.style.opacity = '0.5';
      if (detectAccount) { try { await ensureAccountCanSeeUrl(row.dataset.url); } catch (_) {} }
      var num = row.querySelector('.pr-picker-num');
      var loadResult = await loadPr(row.dataset.url, 'PR ' + (num ? num.textContent : ''));
      if (loadResult.error) {
        window.toast.error('Failed to load PR:\n' + (loadResult.errorSummary || loadResult.error));
        row.removeAttribute('aria-disabled');
        row.removeAttribute('aria-busy');
        row.style.opacity = '1';
        return;
      }
      close();
    }

    // Recent + project-open lists, extracted so account-switch can re-run it.
    var listGen = 0;
    async function refreshLists() {
      var gen = ++listGen;
      recentEl.innerHTML = '';
      recentEl.style.display = '';
      listEl.innerHTML = '<div class="pr-picker-loading">Loading open PRs…</div>';

      window.klaus.pr.recent().then(function (r) {
        if (gen !== listGen) return;
        var items = (r && r.items) || [];
        if (items.length === 0) { recentEl.style.display = 'none'; return; }
        recentEl.innerHTML = '<div class="pr-picker-section-head">Recently reviewed</div>'
          + items.map(function (it) { return renderPrPickerItem(it); }).join('');
        recentEl.querySelectorAll('.pr-picker-item').forEach(function (row) {
          row.addEventListener('click', function () { openRow(row, true); });
        });
      });

      // "Opened by you" — the active account's own open PRs across all repos,
      // most recently opened first. Fire-and-forget; hidden when there are none.
      authoredEl.innerHTML = '';
      window.klaus.pr.authored(selectedAccount).then(function (r) {
        if (gen !== listGen) return;
        var prs = (r && r.prs) || [];
        if (!prs.length) { authoredEl.style.display = 'none'; return; }
        authoredEl.style.display = '';
        authoredEl.innerHTML = '<div class="pr-picker-section-head">Opened by you</div>'
          + prs.map(function (pr) { return renderPrPickerItem(pr); }).join('');
        authoredEl.querySelectorAll('.pr-picker-item[data-url]').forEach(function (row) {
          row.addEventListener('click', function () { openRow(row, false); });
        });
      });

      // Account-scoped: the active account's most recently active repos and
      // their recent open PRs — not the single "current project" (which fails
      // whenever the active account can't see that repo).
      var result = await window.klaus.pr.recentRepos(selectedAccount);
      if (gen !== listGen) return {};
      if (result.error) {
        var isAccess = /^(not-found|auth|sso|scope)$/.test(result.errorKind || '');
        // An outage is nobody's fault and nothing to act on — say so plainly
        // instead of dumping "gh: HTTP 503", and never route it to sign-in.
        var isOutage = result.errorKind === 'outage';
        var text = isOutage
          ? (result.errorSummary || 'GitHub is having an outage.') + ' ' + (result.errorFix || '')
          : isAccess
            ? (result.errorSummary || result.error) + ' Switch accounts above, or paste a URL.'
            : (result.error || '');
        listEl.innerHTML = '<div class="pr-picker-section-head">Recent pull requests</div>'
          + '<div class="' + (isAccess || isOutage ? 'pr-picker-empty' : 'pr-picker-error') + '">' + AppUtils.escHtml(text) + '</div>';
        // Let the account-switch handler know the active account couldn't list
        // for access reasons, so it can offer to (re)sign in to that account.
        return { listErrorKind: isAccess ? (result.errorKind || 'unknown') : null };
      }
      var repos = result.repos || [];
      if (repos.length === 0) {
        listEl.innerHTML = '<div class="pr-picker-section-head">Recent pull requests</div>'
          + '<div class="pr-picker-empty">No open PRs in your recently active repos. Paste a URL above to review any PR.</div>';
        return {};
      }
      listEl.innerHTML = '<div class="pr-picker-section-head">Recent pull requests</div>'
        + repos.map(function (r) {
          return '<div class="pr-picker-repo">' + AppUtils.escHtml(r.repo) + '</div>'
            + r.prs.map(function (pr) {
              return renderPrPickerItem(pr, r.repo);
            }).join('');
        }).join('');
      listEl.querySelectorAll('.pr-picker-item[data-url]').forEach(function (row) {
        row.addEventListener('click', function () { openRow(row, false); });
      });
      return {};
    }

    function signInToGitHub() {
      Dialogs.showGhLogin({
        onSuccess: async function () {
          accountHint.textContent = 'Signed in';
          signInBtn.hidden = true;
          await populateAccountSelect();
          await refreshLists();
        },
        onCancel: function () { accountHint.textContent = ''; },
      });
    }

    var CONNECT = {
      bitbucket: { label: 'Connect Bitbucket…', run: function () {
        Dialogs.showBitbucketLogin({
          onSuccess: async function () {
            accountHint.textContent = 'Bitbucket account connected';
            await populateAccountSelect();
            await refreshLists();
          },
        });
      } },
      gitlab: { label: 'Connect GitLab…', run: async function () {
        accountHint.textContent = 'Run "glab auth login" to sign in (or "brew install glab"). Copied to clipboard.';
        try { await navigator.clipboard.writeText('glab auth login'); } catch (_) {}
        if (window.toast && window.toast.info) {
          window.toast.info("Copied 'glab auth login' to clipboard. Run it in your terminal, then re-open this picker.", { sticky: true });
        }
      } },
      github: { label: 'Connect GitHub…', run: signInToGitHub },
      azure: { label: 'Connect Azure DevOps…', run: function () {
        Dialogs.showAzureLogin({
          onSuccess: async function (account) {
            accountHint.textContent = 'Azure DevOps account connected';
            await populateAccountSelect();
            if (account && account.id && accountSelect) {
              selectedAccount = account.id;
              accountSelect.value = account.id;
            }
          },
        });
      } },
    };

    // Connecting opens a login or writes the clipboard, so it lives on buttons; in the select, arrowing past it would fire it.
    function renderConnectButtons(github, gitlab, bitbucket, azure) {
      var hadFocus = connectRow.contains(document.activeElement);
      connectRow.innerHTML = '';
      [['bitbucket', bitbucket], ['gitlab', gitlab], ['azure', azure], ['github', github]].forEach(function (pair) {
        if (!pair[1]) return;
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'pr-picker-connect';
        b.style.cssText = PICKER_CONNECT_STYLE;
        b.textContent = CONNECT[pair[0]].label;
        b.addEventListener('click', function () {
          accountHint.classList.remove('pr-picker-account-hint-error');
          CONNECT[pair[0]].run();
        });
        connectRow.appendChild(b);
      });
      if (hadFocus) (connectRow.querySelector('button') || accountSelect).focus();
    }

    function offerSignIn(target, why) {
      if (target.startsWith('gitlab:')) {
        accountHint.textContent = 'Run "glab auth login" to re-authenticate this account.';
        return;
      }
      accountHint.textContent = why;
      signInBtn.textContent = 'Sign in to ' + target.replace(/^github:/, '') + '…';
      signInBtn.hidden = false;
    }
    signInBtn.addEventListener('click', signInToGitHub);

    accountSelect.addEventListener('change', async function () {
      var target = accountSelect.value;
      if (!target) return;
      accountHint.textContent = '';
      accountHint.classList.remove('pr-picker-account-hint-error');
      signInBtn.hidden = true;

      selectedAccount = target;
      // Browsing only — we list as `target` via its token; the global gh/glab
      // account switch happens later, when a review is actually opened.
      var opt = accountSelect.options[accountSelect.selectedIndex];
      if (opt && opt.dataset.valid === 'false') {
        offerSignIn(target, 'This account needs to sign in again.');
        return;
      }
      var listed = (await refreshLists()) || {};
      // Expired token: offer a sign-in button rather than opening a login while the user arrows through accounts.
      if (listed.listErrorKind === 'auth' && accountSelect.value === target) {
        offerSignIn(target, 'Sign-in expired for this account.');
      }
    });

    await populateAccountSelect();
    await refreshLists();
  };

  // Clear the red "required" ring from every field that can carry it.
  App.clearFieldFlags = function() {
    [App.modalRepoRow, App.multiRepoRow, App.modalInput, App.modalBaseSelect, App.existingSessionSelect].forEach(function (el) {
      if (!el) return;
      el.classList.remove('modal-field-invalid');
      el.removeAttribute('aria-invalid');
      var fe = App.fieldControl(el);
      if (!fe) return;
      fe.classList.remove('modal-field-invalid');
      fe.removeAttribute('aria-invalid');
      if (fe.getAttribute('aria-describedby') === 'modal-error') fe.removeAttribute('aria-describedby');
    });
  };

  // An enhanced <select> is hidden; its searchable-select trigger is what the user reaches.
  App.fieldControl = function(el) {
    if (el.__ss) return el.__ss.trigger;
    return el.tagName === 'INPUT' ? el : el.querySelector('input, button');
  };

  // Abort a submit: re-enable Create, show the message, ring + focus the field.
  App.failValidation = function(message, fieldEl) {
    App.modalCreate.disabled = false;
    App.syncCreateButtonLabel();
    App.modalError.textContent = message;
    if (fieldEl) {
      fieldEl.classList.add('modal-field-invalid');
      fieldEl.setAttribute('aria-invalid', 'true');
      var focusEl = App.fieldControl(fieldEl);
      if (focusEl) {
        if (fieldEl.__ss) focusEl.classList.add('modal-field-invalid');
        focusEl.setAttribute('aria-invalid', 'true');
        focusEl.setAttribute('aria-describedby', 'modal-error');
      }
      if (focusEl && focusEl.focus) setTimeout(function () { focusEl.focus(); }, 0);
    }
  };

  // Wrapper: an IPC rejection anywhere in the submit flow must not leave the
  // modal stuck on a disabled "Creating..." button with the error only in
  // DevTools.
  App.submitModal = async function() {
    try {
      await App.submitModalInner();
    } catch (e) {
      console.error('[submitModal]', e);
      App.failValidation('Something went wrong: ' + ((e && e.message) || e), null);
    }
  };

  App.submitModalInner = async function() {
    App.modalCreate.disabled = true;
    App.modalCreate.textContent = App.activeTab === 'existing' ? 'Resuming...' : 'Creating...';
    App.modalError.textContent = '';
    App.clearFieldFlags();

    // Snapshot everything the fan-out needs BEFORE the first await. The
    // primary create can take seconds (consent prompt, origin fetch) and the
    // inputs aren't locked meanwhile — live reads after the await could hand
    // secondary repos a different name/base/agent than the primary task got.
    var fanoutRepos = App.activeTab === 'new' ? App.selectedAdditionalRepos() : [];
    // Every repo in this session (primary + "also create in"), so each agent can
    // be seeded with awareness of its siblings (same branch, own worktrees).
    var sessionRepoPaths = [AppState.repoPath].concat(fanoutRepos.map(function (r) { return r.path; })).filter(Boolean);
    // Existing-session resume: filled in by the 'existing' branch below.
    var fanoutResume = [];
    var fanoutSavedList = [];
    var fanoutSessionName = '';
    var fanoutName = App.modalInput.value.trim();
    var fanoutBase = App.selectedBaseBranch;
    // Sessions live in the default ~/klaussy/sessions/<session>/<repo> layout
    // (resolved by the main process when no basePath is passed).
    var fanoutBasePath = null;
    var fanoutMode = App.selectedMode;
    var openInNewWindow = App.openNewWindowCheck.checked;

    // Don't create a session for an agent whose CLI isn't installed — guide the
    // user to set it up first (the modal handles the "Re-check" loop). Returns
    // true for installed agents and 'shell', so this is a no-op in the happy path.
    if (window.agentSetup && !(await window.agentSetup.checkAndPrompt(App.selectedMode))) {
      App.modalCreate.disabled = false;
      App.syncCreateButtonLabel();
      return;
    }

    var result;

    if (App.activeTab === 'new') {
      // A source repo is required for both create and checkout paths.
      if (!AppState.repoPath) {
        return App.failValidation('Select a source repo first.', App.modalRepoRow);
      }
      // A repo picked in an extra row is still cloning — submitting now
      // would silently drop it from the fan-out.
      if (App.pendingRepoClones > 0) {
        return App.failValidation('Still cloning a repo — give it a moment and try again.', App.multiRepoRow);
      }
      // Session layout is ~/klaussy/sessions/<session>/<repo folder name> —
      // two repos with the same folder name would collide on the second
      // create with a baffling "already exists" error.
      var baseNames = {};
      var nameCollision = null;
      [{ path: AppState.repoPath }].concat(fanoutRepos).forEach(function (r) {
        var b = (r.path || '').split('/').filter(Boolean).pop();
        if (baseNames[b] && baseNames[b] !== r.path) nameCollision = b;
        baseNames[b] = r.path;
      });
      if (nameCollision) {
        return App.failValidation('Two repos in this session share the folder name "' + nameCollision + '" — they would collide in the session folder. Rename one clone or create them as separate sessions.', App.multiRepoRow);
      }
      var isDevLoop = App.modalDevLoopCheck && App.modalDevLoopCheck.checked;
      var devLoopTask = (App.modalDevLoopPrompt && App.modalDevLoopPrompt.value.trim()) || '';
      // The agent gets the attachments; the branch name gets the prose alone,
      // with the inline markers stripped back out.
      var devLoopContent = App.devLoopAttachments ? App.devLoopAttachments.compose(devLoopTask) : devLoopTask;
      var devLoopName = App.devLoopAttachments ? App.devLoopAttachments.plain(devLoopTask) : devLoopTask;
      var grantPermissionsCheck = document.getElementById('modal-permissions-check');
      var grantPermissions = grantPermissionsCheck ? grantPermissionsCheck.checked : false;
      var name = App.modalInput.value.trim();

      if (isDevLoop && !name && devLoopName) {
        var issueMatch = devLoopName.match(/(?:issues|pull|merge_requests)[/](\d+)/i);
        if (issueMatch) {
          name = 'issue-' + issueMatch[1];
        } else {
          name = devLoopName.slice(0, 30).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        }
      }

      var initialPrompt = undefined;
      if (isDevLoop && devLoopContent) {
        var skillName = (window.klaus && window.klaus.skills && window.klaus.skills.resolveSkill)
          ? await window.klaus.skills.resolveSkill(AppState.repoPath, App.selectedMode, 'rest-of-the-owl')
          : null;
        var permSkill = grantPermissions && (window.klaus && window.klaus.skills && window.klaus.skills.resolveSkill)
          ? await window.klaus.skills.resolveSkill(AppState.repoPath, App.selectedMode, 'grant-permissions')
          : null;

        var prefix = permSkill
          ? ('Use your "' + permSkill + '" skill first to grant routine dev permissions so you can work unprompted, then use')
          : 'Use';

        if (skillName) {
          initialPrompt = prefix + ' your "' + skillName + '" skill to plan and implement this task end-to-end:\n\n' + devLoopContent;
        } else {
          initialPrompt = prefix + ' your rest-of-the-owl skill to plan and implement this task end-to-end:\n\n' + devLoopContent;
        }
      } else if (grantPermissions) {
        var singlePermSkill = (window.klaus && window.klaus.skills && window.klaus.skills.resolveSkill)
          ? await window.klaus.skills.resolveSkill(AppState.repoPath, App.selectedMode, 'grant-permissions')
          : null;
        if (singlePermSkill) {
          initialPrompt = 'Use your "' + singlePermSkill + '" skill to configure the permissions allow-list for routine development in this repo.';
        }
      }

      if (name) {
        // The branch name is sanitized to [a-zA-Z0-9_-]; a name with no
        // letters/digits would collapse to an empty branch and fail in git.
        if (!/[a-zA-Z0-9]/.test(name)) {
          return App.failValidation('Name must include at least one letter or number.', App.modalInput);
        }
        // Name typed: create a new branch with that name, based on the
        // selected branch (or the default if none picked).
        result = await window.klaus.task.create(
          name,
          AppState.repoPath,
          App.selectedMode,
          null,
          undefined,
          App.selectedBaseBranch || null,
          undefined,
          sessionRepoPaths,
          initialPrompt,
          grantPermissions,
        );
      } else if (App.baseBranchUserPicked && App.selectedBaseBranch) {
        // No name, but the user *deliberately* picked a branch: check it out
        // directly so they can continue work on it in a fresh worktree. We
        // require an explicit pick (not the auto-default) so an unnamed submit
        // with the default branch still asks for a name instead of trying to
        // re-check-out the primary worktree's branch.
        // A branch can only live in one worktree — if it's already checked out,
        // tell the user to name a new branch off it rather than failing in git.
        var picked = App.baseBranchData.find(function (b) { return b.localName === App.selectedBaseBranch; });
        if (picked && picked.inWorktree) {
          return App.failValidation('"' + App.selectedBaseBranch + '" is already checked out in another worktree. Enter a name to branch off it instead.', App.modalBaseSelect);
        }
        result = await window.klaus.task.checkoutBranch(
          AppState.repoPath,
          App.selectedBaseBranch,
          App.selectedMode,
          null,
        );
      } else {
        return App.failValidation('Name the session, or pick an existing branch in the repo row to continue it.', App.modalInput);
      }
    } else {
      // Existing Session: resume every worktree in the picked session (one
      // unit across repos), each with its saved agent + session id where
      // known. Option values carry an "s:" / "b:" prefix (session folder vs
      // legacy branch group) — strip it for display/task naming.
      var sessKey = App.existingSessionSelect.value;
      if (!sessKey) {
        return App.failValidation('Pick a session to resume.', App.existingSessionSelect);
      }
      var sessName = sessKey.slice(2);
      var sessWts = (App.existingSessionsMap[sessKey] || []).filter(function (w) { return !w.active; });
      if (!sessWts.length) {
        return App.failValidation('Every worktree in this session is already open.', App.existingSessionSelect);
      }
      try {
        fanoutSavedList = (await window.klaus.session.listSaved()) || [];
      } catch (e) {
        fanoutSavedList = [];
      }
      fanoutSessionName = sessName;
      result = await App.resumeSessionWorktree(sessWts[0], sessName, fanoutSavedList, App.selectedMode);
      fanoutResume = sessWts.slice(1);
    }

    App.modalCreate.disabled = false;
    App.syncCreateButtonLabel();

    // The worktree already exists on disk (commonly a session we created but
    // never persisted). Rather than dead-ending, ask whether to open it, then
    // resume it in place.
    if (result && result.exists) {
      var openExisting = window.confirm(
        'A session named "' + name + '" already exists:\n\n' + result.worktreePath +
        '\n\nOpen the existing session instead?'
      );
      if (!openExisting) {
        App.modalError.textContent = 'Session "' + name + '" already exists. Pick a different name, or open it from the Existing Session tab.';
        return;
      }
      result = await window.klaus.session.resume({
        sessionId: result.sessionId || null,
        name: result.name || name,
        worktreePath: result.worktreePath,
        branch: result.branch,
        mode: App.selectedMode,
        repoPath: result.repoPath,
      });
    }

    // User declined the agent's worktree-trust prompt — close quietly.
    if (result && result.cancelled) { App.hideModal(); return; }
    if (!result || result.error) {
      App.modalError.textContent = (result && result.error) || 'Failed to start the session.';
      return;
    }

    // Non-fatal: base branch couldn't be freshened from origin before the
    // worktree was created — the task still started from the local state.
    if (result.warning) window.toast.warn(result.warning);
    // Visible evidence of the pre-create fetch+pull ("pulled main a1b2c3d →
    // e4f5a6b" / "up to date") — silence here read as "nothing happened".
    if (result.freshenInfo) {
      var freshRepo = result.repoPath ? result.repoPath.split('/').filter(Boolean).pop() + ': ' : '';
      window.toast.info(freshRepo + result.freshenInfo);
    }


    // "New window": this window creates the tasks (instances are global) but
    // doesn't render them; the ids are handed to a fresh window once the
    // whole fan-out has finished.
    var newWindowIds = openInNewWindow ? [result.id] : null;
    var finalizeNewWindow = function () {
      if (!newWindowIds) return;
      var ids = newWindowIds;
      newWindowIds = null; // both fan-out chains call this; only fire once
      window.klaus.ui.newWindowWithTasks(ids).then(function (res) {
        if (res && res.error) throw new Error(res.error);
        window.toast.success('Session opened in a new window');
      }).catch(function (e) {
        console.error('[new-window-with-tasks]', e);
        // Don't strand invisible tasks: render them here instead.
        window.klaus.task.list().then(function (all) {
          var added = 0;
          var firstId = null;
          ids.forEach(function (tid) {
            if (AppState.tasks.get(tid)) return;
            var info = (all || []).find(function (x) { return x.id === tid; });
            if (!info) return;
            App.addTaskToUI(info);
            added++;
            if (firstId === null) firstId = tid;
          });
          if (added > 1 && TerminalManager.currentLayout() === 'single') {
            TerminalManager.setLayout(added >= 3 ? 'grid' : 'columns');
          }
          if (firstId !== null) App.switchToTask(firstId);
          window.toast.error('Could not open a new window — session opened here instead.');
        }).catch(function (e2) {
          console.error('[new-window fallback]', e2);
          window.toast.error('Could not open a new window or render the session here — its agents are still running; restart the app to reattach.');
        });
      });
    };

    App.hideModal();
    if (!newWindowIds) {
      App.addTaskToUI(result);
      App.switchToTask(result.id);
      if (isDevLoop && result && result.id && window.DevLoopPanel && window.DevLoopPanel.startDevLoop) {
        window.DevLoopPanel.startDevLoop(result.id, devLoopTask);
      }
    } else if (isDevLoop && result && result.id) {
      // The PR auto-fixer keys off this flag, and startDevLoop (which normally sets it) only runs here.
      window.klaus.task.markDevLoop(result.id);
    }

    // Multi-repo / session-resume creates open side by side immediately — in
    // single layout the extra tasks would spawn invisibly and look like they
    // failed. Columns for two terminals, grid once there are three or more.
    var extraCount = fanoutRepos.length + fanoutResume.length;
    if (!newWindowIds && extraCount > 0 && TerminalManager.currentLayout() === 'single') {
      TerminalManager.setLayout(extraCount >= 2 ? 'grid' : 'columns');
    }
    if (newWindowIds && !extraCount) finalizeNewWindow();

    // Fan the same task out to the "Also create in" repos: same branch name
    // and worktree naming schema in each. Sequential on purpose — each spawn
    // can pop a worktree-consent prompt, and parallel creates would stack
    // dialogs. Per-repo failures don't stop the rest; they're reported at the
    // end so successful repos keep their tasks.
    if (fanoutRepos.length) {
      var failures = [];
      var skipped = [];
      var created = 0;
      var fanout = fanoutRepos.reduce(function (chain, repo) {
        return chain.then(function () {
          // Each row carries its own base branch (repos in one ticket often
          // default to different branches); fall back to the primary's pick,
          // and create-task still has baseBranchFallback as the last resort.
          var repoBase = repo.baseBranch || fanoutBase || null;
          var call = fanoutName
            ? window.klaus.task.create(fanoutName, repo.path, fanoutMode, fanoutBasePath, undefined, repoBase, true, sessionRepoPaths)
            : window.klaus.task.checkoutBranch(repo.path, repoBase || fanoutBase, fanoutMode, fanoutBasePath);
          return call.then(function (res) {
            // Everything in here counts as this repo's outcome — a throw from
            // addTaskToUI/toast must not kill the chain for the repos after it.
            try {
              if (!res || res.error) {
                failures.push(repo.name + ': ' + ((res && res.error) || 'failed'));
                return;
              }
              if (res.cancelled) { skipped.push(repo.name); return; }
              if (res.warning) window.toast.warn(repo.name + ': ' + res.warning);
              if (res.freshenInfo) window.toast.info(repo.name + ': ' + res.freshenInfo);
              if (newWindowIds) newWindowIds.push(res.id); else App.addTaskToUI(res);
              created++;
            } catch (e) {
              console.error('[multi-repo fanout]', repo.name, e);
              failures.push(repo.name + ': ' + ((e && e.message) || e));
            }
          }, function (e) {
            failures.push(repo.name + ': ' + ((e && e.message) || e));
          });
        });
      }, Promise.resolve());
      fanout.then(function () {
        if (failures.length) {
          window.toast.error('Could not create in ' + failures.join(' · '));
        }
        if (skipped.length) {
          window.toast.info('Skipped (trust prompt declined): ' + skipped.join(', '));
        }
        if (!failures.length && !skipped.length) {
          window.toast.success('Created in ' + (created + 1) + ' repos');
        }
        finalizeNewWindow();
      }).catch(function (e) {
        // Belt-and-braces: the chain shouldn't reject, but if it ever does the
        // user must not be left believing every repo got its task — and the
        // already-created tasks must still reach a window.
        console.error('[multi-repo fanout]', e);
        window.toast.error('Multi-repo creation was interrupted: ' + ((e && e.message) || e));
        finalizeNewWindow();
      });
    }

    // Existing-session fan-out: resume the rest of the session's worktrees.
    // Same sequential / per-repo failure semantics as the repo fan-out.
    if (fanoutResume.length) {
      var rsFailures = [];
      var rsSkipped = [];
      var rsResumed = 0;
      var rsFanout = fanoutResume.reduce(function (chain, wt) {
        return chain.then(function () {
          return App.resumeSessionWorktree(wt, fanoutSessionName, fanoutSavedList, fanoutMode).then(function (res) {
            try {
              if (!res || res.error) {
                rsFailures.push(wt.repoName + ': ' + ((res && res.error) || 'failed'));
                return;
              }
              if (res.cancelled) { rsSkipped.push(wt.repoName); return; }
              if (newWindowIds) newWindowIds.push(res.id); else App.addTaskToUI(res);
              rsResumed++;
            } catch (e) {
              console.error('[session resume fanout]', wt.path, e);
              rsFailures.push(wt.repoName + ': ' + ((e && e.message) || e));
            }
          }, function (e) {
            rsFailures.push(wt.repoName + ': ' + ((e && e.message) || e));
          });
        });
      }, Promise.resolve());
      rsFanout.then(function () {
        if (rsFailures.length) {
          window.toast.error('Could not resume ' + rsFailures.join(' · '));
        }
        if (rsSkipped.length) {
          window.toast.info('Skipped (trust prompt declined): ' + rsSkipped.join(', '));
        }
        if (!rsFailures.length && !rsSkipped.length) {
          window.toast.success('Resumed session in ' + (rsResumed + 1) + ' repos');
        }
        finalizeNewWindow();
      }).catch(function (e) {
        console.error('[session resume fanout]', e);
        window.toast.error('Session resume was interrupted: ' + ((e && e.message) || e));
        finalizeNewWindow();
      });
    }
  };

})(window.App);
