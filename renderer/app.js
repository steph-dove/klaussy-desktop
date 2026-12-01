// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
window.App = window.App || {};

(async function(App) {
  App.tasks = AppState.tasks;
  App.ciStatusMap = AppState.ciStatusMap;
  App.isSecondaryWindow = new URLSearchParams(window.location.search).has('secondary');
  App.layouts = ['single', 'columns', 'grid'];
  App.layoutIcons = { single: '\u25A8', columns: '\u2759\u2759', grid: '\u2637' };
  App.appEl = document.getElementById('app');
  App.taskList = document.getElementById('task-list');
  App.btnNewTask = document.getElementById('btn-new-task');
  App.btnLayout = document.getElementById('btn-layout');
  App.btnDiff = document.getElementById('btn-diff');
  App.diffReveal = document.getElementById('diff-reveal');
  App.terminalsEl = document.getElementById('terminals');
  App.emptyState = document.getElementById('empty-state');
  App.sidebar = document.getElementById('sidebar');
  App.btnSidebarToggle = document.getElementById('btn-sidebar-toggle');
  App.sidebarToggleIcon = document.getElementById('sidebar-toggle-icon');
  App.sidebarToggleLabel = document.getElementById('sidebar-toggle-label');

  // ---- Prevent Electron default file drag-and-drop navigation ----
  document.addEventListener('dragover', function (e) {
    e.preventDefault();
  });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
  });

  // ---- Directory picker dialog (replaces native NSOpenPanel) ----
  // NSOpenPanel can wedge/freeze the app on Open; this paste/drag prompt
  // bypasses it. Resolves a Promise to the selected path or null on cancel.
  window.pickDirectoryPopup = (function () {
    const overlay = document.getElementById('dir-pick-overlay');
    const drop = document.getElementById('dir-pick-drop');
    const input = document.getElementById('dir-pick-input');
    const titleEl = document.getElementById('dir-pick-title');
    const errEl = document.getElementById('dir-pick-error');
    const okBtn = document.getElementById('dir-pick-ok');
    const cancelBtn = document.getElementById('dir-pick-cancel');
    const browseBtn = document.getElementById('dir-pick-browse');
    let allowFiles = false;
    const recentsBtn = document.getElementById('dir-pick-recents-btn');
    const recentsList = document.getElementById('dir-pick-recents-list');
    let resolver = null;
    let activeRecentsKind = null; // populated per-open via opts.recentsKind

    function closeRecents() {
      recentsList.hidden = true;
      recentsBtn.setAttribute('aria-expanded', 'false');
    }

    function close(result) {
      overlay.style.display = 'none';
      input.value = '';
      errEl.textContent = '';
      A11y.fieldError(input, null);
      drop.classList.remove('drag-over');
      closeRecents();
      activeRecentsKind = null;
      if (resolver) { const r = resolver; resolver = null; r(result); }
    }

    okBtn.addEventListener('click', function () {
      const v = input.value.trim();
      if (!v) { A11y.fieldError(input, 'Enter a path or drag a folder in.'); return; }
      close(v);
    });
    cancelBtn.addEventListener('click', function () { close(null); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(null); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') okBtn.click();
      if (e.key === 'Escape') close(null);
    });

    ['dragenter', 'dragover'].forEach(function (evt) {
      drop.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        drop.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      drop.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        drop.classList.remove('drag-over');
      });
    });
    drop.addEventListener('drop', function (e) {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      const p = window.klaus.fs.getPathForFile(file);
      if (p) input.value = p;
    });

    // Native Finder Browse — uses the parentless browse-directory IPC so
    // it can't get wedged by the scopedbookmarksagent issue. Drag/paste
    // remain as fallbacks if it ever does hang.
    browseBtn.addEventListener('click', async function () {
      const dir = await window.klaus.repo.browseDirectory(allowFiles);
      if (dir) input.value = dir;
    });

    // Recents dropdown — only shown when the caller passes opts.recentsKind.
    // Lists paths from config.recentPaths[kind], picking fills the input,
    // × removes the entry from the cache.
    function escForAttr(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    }
    function openRecents() {
      if (!activeRecentsKind) return;
      window.klaus.repo.recentPathsGet().then(function (r) {
        const items = (r && r[activeRecentsKind]) || [];
        if (!items.length) {
          recentsList.innerHTML = '<div class="modal-recents-empty">No recent paths yet</div>';
        } else {
          recentsList.innerHTML = items.map(function (p) {
            return '<div class="modal-recents-item" data-path="' + escForAttr(p) + '">'
              + '<button type="button" class="modal-recents-pick">' + escForAttr(p) + '</button>'
              + '<button type="button" class="modal-recents-remove" title="Remove from recents" aria-label="Remove from recents" data-path="' + escForAttr(p) + '">×</button>'
            + '</div>';
          }).join('');
        }
        recentsList.hidden = false;
        recentsBtn.setAttribute('aria-expanded', 'true');
        focusFirstRecent();
      });
    }
    var focusFirstRecent = A11y.popupList(recentsBtn, recentsList, '.modal-recents-pick', closeRecents);
    recentsBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (recentsList.hidden) openRecents(); else closeRecents();
    });
    recentsList.addEventListener('click', function (e) {
      const rm = e.target.closest('.modal-recents-remove');
      if (rm) {
        e.stopPropagation();
        const p = rm.getAttribute('data-path');
        window.klaus.repo.recentPathsRemove(activeRecentsKind, p).then(openRecents);
        return;
      }
      const pick = e.target.closest('.modal-recents-item');
      if (pick) {
        e.stopPropagation();
        var hadFocus = recentsList.contains(document.activeElement);
        input.value = pick.getAttribute('data-path');
        closeRecents();
        if (hadFocus) recentsBtn.focus();
      }
    });
    document.addEventListener('click', function (e) {
      if (recentsList.hidden) return;
      if (recentsBtn.contains(e.target) || recentsList.contains(e.target)) return;
      closeRecents();
    });

    return function pickDirectoryPopup(opts) {
      opts = opts || {};
      allowFiles = !!opts.allowFiles;
      titleEl.textContent = opts.title || 'Select folder';
      input.placeholder = opts.placeholder
        || (allowFiles ? 'Drag a folder or file here, or paste a path' : 'Drag a folder here or paste a path');
      errEl.textContent = '';
      input.value = '';
      activeRecentsKind = opts.recentsKind || null;
      recentsBtn.hidden = !activeRecentsKind;
      closeRecents();
      overlay.style.display = 'flex';
      setTimeout(function () { input.focus(); }, 50);
      return new Promise(function (resolve) { resolver = resolve; });
    };
  })();

  // ---- Init Theme (Phase 5) ----
  ThemeManager.init();

  // ---- Init Diff Panel (Phase 1) & PR Panel ----
  DiffPanel.init();
  PRPanel.init();
  PlanPanel.init();
  DevLoopPanel.init();
  ConflictPanel.init();
  DiffPanel.setCommentCallback(function (text) {
    if (AppState.activeTaskId) {
      window.klaus.terminal.write(AppState.activeTaskId, text + '\n');
    }
  });

  // ---- Repo-intel notifications ----
  // klaussy-repo-conventions runs in the background at session create; these
  // toasts are the only visible evidence (artifacts land in the unshown BASE repo).
  if (window.klaus.task.onRepoIntelEvent) {
    window.klaus.task.onRepoIntelEvent(function (ev) {
      if (!ev) return;
      // Tool auto-install lifecycle (klaussy-repo-conventions + klaussy-agents
      // from PyPI) — these events carry no repoPath.
      if (ev.type === 'tools-installing') {
        window.toast.info('Installing repo-analysis tools (' + (ev.missing || []).join(', ') + ') via ' + (ev.installer || 'pipx') + '…');
        return;
      }
      if (ev.type === 'tools-installed') {
        window.toast.success('Repo-analysis tools installed (' + (ev.installed || []).join(', ') + ') — repo intelligence is ready');
        return;
      }
      if (ev.type === 'tools-failed') {
        window.toast.warn('Repo-analysis tools (' + (ev.missing || []).join(', ') + ') couldn’t be installed automatically (' + (ev.reason || 'unknown') + '). Maussian will retry in the background.');
        return;
      }
      if (ev.type === 'launchers-failed') {
        window.toast.warn('The klaussy launchers Maussian sets up for agents aren’t working: ' + (ev.reason || 'unknown error') + '. Agent hooks that call klaussy-hook may fail.');
        return;
      }
      if (ev.type === 'tools-outdated') {
        var msg = 'klaussy-agents is out of date (' + (ev.current || '?') + ' → needs ' + (ev.min || '?') + '). '
          + (ev.reason === 'local-init'
            ? 'Agent skills aren’t set up in your repos until you upgrade, so Maussian’s files stay out of git.'
            : 'New agent skills won’t appear in your repos until you upgrade.');
        if (window.klaus.task.upgradeReviewTools) {
          window.toast.action('warn', msg, 'Upgrade now', function () {
            window.toast.info('Upgrading klaussy-agents…');
            window.klaus.task.upgradeReviewTools().then(function (res) {
              if (res && res.ok) {
                window.toast.success('klaussy-agents upgraded to ' + res.version + ' — repos pick up new skills on next open');
              } else {
                window.toast.warn('Upgrade didn’t complete'
                  + (res && res.version ? ' (still ' + res.version + ')' : '')
                  + '. Try manually: pipx upgrade klaussy-agents  (or: uv tool upgrade klaussy-agents)');
              }
            }).catch(function (e) {
              window.toast.warn('Upgrade failed: ' + (e && e.message ? e.message : e));
            });
          });
        } else {
          window.toast.warn(msg + ' Run: pipx upgrade klaussy-agents');
        }
        return;
      }
      if (!ev.repoPath) return;
      var repoName = ev.repoPath.split('/').filter(Boolean).pop();
      if (ev.type === 'started') {
        window.toast.info(repoName + (ev.enriching
          ? ': graphing the repo and building conventions-aware skills (Maussian init + Claude enrichment — may take a few minutes)…'
          : ': graphing the repo and extracting conventions…'));
      } else if (ev.type === 'generated') {
        if (ev.enrichFailed) {
          window.toast.warn(repoName + ': repo graphed + skills ready, but Claude enrichment of CLAUDE.md failed — will retry on a later session');
        } else {
          window.toast.success(repoName + ': repo graphed + conventions ready'
            + (ev.wroteSkills ? ' (CLAUDE.md, rules, skills, import graph)' : ' (import graph)')
            + ' — agents are now conventions-aware');
        }
      } else if (ev.type === 'fresh') {
        window.toast.info(repoName + ': conventions + repo graph loaded (cached) — agents are conventions-aware');
      } else if (ev.type === 'failed') {
        var why = ev.error || '';
        // A raw "spawn conventions ENOENT" is meaningless to users — the CLI
        // isn't on PATH yet. Translate it into something actionable.
        if (/ENOENT/i.test(why)) why = 'analysis tools not found on PATH — they may still be installing, or run: pipx install klaussy-repo-conventions klaussy-agents';
        else if (!why) why = 'is klaussy/conventions installed?';
        window.toast.warn(repoName + ': repo analysis unavailable (' + why + ') — agents run without repo intelligence');
      }
    });
  }

  // ---- Pre-commit review notifications ----
  // Both surfaces (Commit button + git hook from any terminal) broadcast
  // their lifecycle — seeing checks run, even on the good path, is the point.
  if (window.klaus.task.onPrecommitEvent) {
    window.klaus.task.onPrecommitEvent(function (ev) {
      if (!ev || !ev.wtName) return;
      var gate = ev.kind === 'push' ? 'pre-push review' : 'pre-commit review';
      var scope = ev.kind === 'push' ? 'push range' : 'staged changes';
      if (ev.type === 'started') {
        window.toast.info('🛡 ' + ev.wtName + ': ' + gate + ' running — ' + (ev.provider || 'agent') + ' checking silent failures, secrets, debug leftovers, landmines + lint…');
      } else if (ev.type === 'passed') {
        window.toast.success('🛡 ' + ev.wtName + ': ' + gate + ' passed — ' + scope + ' clean across all lenses');
      } else if (ev.type === 'findings') {
        window.toast.warn('🛡 ' + ev.wtName + ': ' + gate + ' found ' + ev.findingsCount + ' issue' + (ev.findingsCount === 1 ? '' : 's') + ' — see the terminal or commit panel');
      } else if (ev.type === 'error') {
        window.toast.warn('🛡 ' + ev.wtName + ': ' + gate + ' could not run (' + (ev.error || 'unknown') + ') — proceeded unreviewed');
      } else if (ev.type === 'comments-stripped') {
        window.toast.info('🛡 ' + ev.wtName + ': tidied verbose comments in ' + ev.count + ' file' + (ev.count === 1 ? '' : 's') + ' before review');
      } else if (ev.type === 'comments-skipped') {
        window.toast.warn('🛡 ' + ev.wtName + ': skipped comment cleanup on ' + ev.count + ' file' + (ev.count === 1 ? '' : 's') + ' with unstaged edits — stage them fully to tidy');
      }
    });
  }

  // ---- Handle Claude → shell conversion ----
  window.klaus.task.onConverted(function (data) {
    var t = App.tasks.get(data.id);
    if (!t) return;
    // Remember which agent just exited so the Resume button re-launches THAT
    // agent (not hardcoded to Claude).
    if (t.mode && t.mode !== 'shell') t.resumeAgent = t.mode;
    t.alive = true;
    t.mode = 'shell';
    App.updateSidebarItem(data.id);
    App.updateSidebarMode(data.id, 'shell');
    if (window.TerminalManager && TerminalManager.refreshAgentChip) TerminalManager.refreshAgentChip(data.id);
    App.showResumeButton(data.id, t);
    // Refit terminal and sync size to new shell pty
    setTimeout(function () {
      t.fitAddon.fit();
      t.terminal.scrollToBottom();
      window.klaus.terminal.resize(data.id, t.terminal.cols, t.terminal.rows);
    }, 100);
  });

  // A task the main process opened on our behalf (Nemesis8 in-app setup, fired
  // from the Preferences window) — render it and switch to it so the user lands
  // in the terminal where the sign-in is running.
  if (window.klaus.task.onOpenExternalTask) {
    window.klaus.task.onOpenExternalTask(function (task) {
      if (!task || !task.id || App.tasks.get(task.id)) return;
      App.addTaskToUI(task);
      App.switchToTask(task.id);
    });
  }

  // ---- Handle notification click → focus task ----
  window.klaus.task.onNotificationClicked(function (data) {
    App.switchToTask(data.id);
  });

  // ---- CI/CD Status (Feature 3) ----
  window.klaus.task.onCIStatusUpdate(function (data) {
    App.ciStatusMap.set(data.id, data.runs);
    App.updateCIStatusIcon(data.id, data.runs);
  });

  // ---- Auto-fetch updates (Feature 15) ----
  window.klaus.task.onAutoFetchUpdate(function (data) {
    // If the updated task is active and diff panel is open, refresh ahead/behind
    if (data.id === AppState.activeTaskId && DiffPanel.isVisible()) {
      DiffPanel.updateAheadBehind();
    }
  });

  // ---- Save UI state before quit ----
  // Only the main window owns the persistent UI state — secondary windows
  // and popouts would otherwise clobber each other on their own timer ticks.
  if (!App.isSecondaryWindow) {
    window.klaus.session.onBeforeQuit(function () {
      var state = {
        diffPanelOpen: DiffPanel.isVisible(),
        selectedFile: DiffPanel.getSelectedFile(),
      };
      window.klaus.session.saveUIState(state);
    });

    // Also save periodically in case of crash
    setInterval(function () {
      var state = {
        diffPanelOpen: DiffPanel.isVisible(),
        selectedFile: DiffPanel.getSelectedFile(),
      };
      window.klaus.session.saveUIState(state);
    }, 10000);
  }

  // Diff panel toggle
  App.btnDiff.addEventListener('click', function () {
    if (DiffPanel.isVisible()) {
      DiffPanel.hide();
      App.btnDiff.classList.remove('active');
    } else {
      if (AppState.activeSessionName) {
        DiffPanel.updateSession(AppState.activeSessionName);
        DiffPanel.show();
        var activePath = DiffPanel.getActiveWorktreePath();
        if (activePath && window.PRPanel) {
          window.PRPanel.setWorktree(activePath);
        }
        App.btnDiff.classList.add('active');
      } else {
        var task = App.tasks.get(AppState.activeTaskId);
        if (task) {
          DiffPanel.show(task.worktreePath);
          PRPanel.setWorktree(task.worktreePath);

          App.btnDiff.classList.add('active');
          if (!task.branch) App.forceFilesTab();
        }
      }
    }
  });

  // The right-edge reveal handle is just a more discoverable trigger for the
  // same toggle — defer to btn-diff so its session/task routing and active
  // state stay in one place.
  if (App.diffReveal) {
    App.diffReveal.addEventListener('click', function () {
      App.btnDiff.click();
    });
  }

  // ---- Branchless-task UI (Open Folder flow) ----
  //
  // Tasks opened via "Open Folder" have no branch; the orange warning banner
  // lives in that terminal's container. The active-task signal still controls
  // diff-panel tab visibility (git-only tabs hide) and default Files selection.
  App.filesTabBtn = document.querySelector('#diff-tabs .diff-tab[data-tab="files"]');

  window.BranchlessUI = {
    apply: function (task) {
      var branchless = !!(task && !task.branch);
      document.body.classList.toggle('task-branchless', branchless);
      if (branchless && DiffPanel.isVisible()) {
        var activeTab = document.querySelector('#diff-tabs .diff-tab.active');
        var hidden = activeTab && ['changes', 'pr', 'history', 'env', 'plan'].indexOf(activeTab.dataset.tab) !== -1;
        if (hidden) App.forceFilesTab();
      }
    },
  };
  // Subscribe to the task-switch event instead of being called directly from
  // terminal-manager. The `.apply` method stays exposed for any caller that
  // needs to force a re-evaluation without a full task switch.
  Events.on('task:switched', function (detail) {
    window.BranchlessUI.apply(detail && detail.task);
  });

  // ---- Diff Panel Resize ----
  (function () {
    var handle = document.getElementById('diff-resize-handle');
    var panel = document.getElementById('diff-panel');
    var dragging = false;
    var DEFAULT_WIDTH = 400;
    var MIN_WIDTH = 250;
    var MAX_WIDTH_RATIO = 0.8;

    handle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      dragging = true;
      handle.classList.add('active');
      panel.classList.add('resizing');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    });

    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var containerRight = panel.parentElement.getBoundingClientRect().right;
      var newWidth = containerRight - e.clientX;
      var maxWidth = window.innerWidth * MAX_WIDTH_RATIO;
      newWidth = Math.max(MIN_WIDTH, Math.min(newWidth, maxWidth));
      panel.style.width = newWidth + 'px';
    });

    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('active');
      panel.classList.remove('resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.dispatchEvent(new Event('resize'));
    });

    function togglePreset() {
      var current = panel.getBoundingClientRect().width;
      if (current > DEFAULT_WIDTH + 50) {
        panel.style.width = DEFAULT_WIDTH + 'px';
      } else {
        panel.style.width = Math.floor(window.innerWidth * 0.6) + 'px';
      }
      window.dispatchEvent(new Event('resize'));
    }
    handle.addEventListener('dblclick', togglePreset);

    A11y.splitter(handle, {
      label: 'Resize changes panel',
      grow: 'ArrowLeft',
      min: function () { return MIN_WIDTH; },
      max: function () { return window.innerWidth * MAX_WIDTH_RATIO; },
      get: function () { return panel.getBoundingClientRect().width; },
      set: function (w) { panel.style.width = w + 'px'; },
      commit: function () { window.dispatchEvent(new Event('resize')); },
      onEnter: togglePreset,
    });
  })();

  // ---- Project Switcher (extracted to project-switcher.js) ----
  App.loadProjects = ProjectSwitcher.loadProjects;

  App.filterTaskList = ProjectSwitcher.filterTaskList;

  // ---- New Window ----
  App.btnNewWindow = document.getElementById('btn-new-window');

  App.btnNewWindow.addEventListener('click', function () {
    window.klaus.ui.newWindow();
  });

  // ---- Preferences (B1-B4) ----
  App.btnPrefs = document.getElementById('btn-prefs');

  Voice.init();

  // Apply preference changes broadcast from main process
  window.klaus.ui.onPreferencesChanged(function (prefs) {
    if (prefs.voiceInput !== undefined) Voice.setEnabled(prefs.voiceInput);
    if (prefs.voiceMicId !== undefined) Voice.setMicId(prefs.voiceMicId);
    if (prefs.fontSize !== undefined || prefs.fontFamily !== undefined ||
        prefs.lineHeight !== undefined || prefs.cursorStyle !== undefined) {
      App.tasks.forEach(function (task, id) {
        if (prefs.fontSize !== undefined) {
          AppState.currentFontSize = prefs.fontSize;
          task.terminal.options.fontSize = prefs.fontSize;
        }
        if (prefs.fontFamily !== undefined) {
          task.terminal.options.fontFamily = AppUtils.terminalFont(prefs.fontFamily);
        }
        if (prefs.lineHeight !== undefined) {
          task.terminal.options.lineHeight = prefs.lineHeight;
        }
        if (prefs.cursorStyle !== undefined) {
          task.terminal.options.cursorStyle = prefs.cursorStyle;
        }
        task.fitAddon.fit();
        task.terminal.scrollToBottom();
        window.klaus.terminal.resize(id, task.terminal.cols, task.terminal.rows);
      });
    }
    if (prefs.theme !== undefined) {
      ThemeManager.apply(prefs.theme.preset);
    }
    if (prefs.screenReaderMode !== undefined || prefs.screenReaderActive !== undefined) {
      if (!AppState.savedPrefs) AppState.savedPrefs = {};
      if (prefs.screenReaderMode !== undefined) AppState.savedPrefs.screenReaderMode = prefs.screenReaderMode;
      if (prefs.screenReaderActive !== undefined) AppState.savedPrefs.screenReaderActive = prefs.screenReaderActive;
      var sr = AppUtils.screenReaderMode(AppState.savedPrefs);
      App.tasks.forEach(function (task) {
        task.terminal.options.screenReaderMode = sr;
        (task.subTerminals || []).forEach(function (sub) { sub.terminal.options.screenReaderMode = sr; });
      });
      var pr = window.PrReview;
      [pr && pr.chatTerminal, pr && pr.implTerminal].forEach(function (rt) {
        if (rt) rt.terminal.options.screenReaderMode = sr;
      });
      if (window.FileBrowser && window.FileBrowser.setScreenReaderMode) window.FileBrowser.setScreenReaderMode(sr);
    }
    // Keep the single global default-agent state in sync when it's changed in
    // Preferences, and refresh any agent split buttons showing it.
    if (prefs.defaultProvider !== undefined || prefs.defaultMode !== undefined) {
      if (!AppState.savedPrefs) AppState.savedPrefs = {};
      var dp = prefs.defaultProvider || prefs.defaultMode;
      AppState.savedPrefs.defaultProvider = dp;
      AppState.savedPrefs.defaultMode = dp;
      document.dispatchEvent(new CustomEvent('klaussy:default-agent-changed', { detail: { agent: dp } }));
    }
  });

  // Load saved terminal preferences on startup
  window.klaus.ui.getPreferences().then(function (prefs) {
    AppState.savedPrefs = prefs;
    Voice.setEnabled(prefs.voiceInput !== false);
    Voice.setMicId(prefs.voiceMicId);
    if (prefs.fontSize && prefs.fontSize !== 13) AppState.currentFontSize = prefs.fontSize;
  });

  // ---- Theme Picker (Phase 5) ----
  App.btnTheme = document.getElementById('btn-theme');

  App.themeOverlay = document.getElementById('theme-overlay');
  App.themeList = document.getElementById('theme-list');
  App.themeClose = document.getElementById('theme-close');

  App.btnTheme.addEventListener('click', App.showThemePicker);

  App.themeClose.addEventListener('click', function () { App.themeOverlay.style.display = 'none'; });
  App.themeOverlay.addEventListener('click', function (e) {
    if (e.target === App.themeOverlay) App.themeOverlay.style.display = 'none';
  });

  // Update terminal themes when theme changes — primary AND sub-terminals, so
  // a live dark↔light switch doesn't leave an open sub-terminal on the stale
  // theme (e.g. dark fg on a now-light background).
  window.addEventListener('theme-changed', function () {
    var theme = ThemeManager.getTerminalTheme();
    App.tasks.forEach(function (task) {
      task.terminal.options.theme = theme;
      (task.subTerminals || []).forEach(function (sub) {
        if (sub && sub.terminal) sub.terminal.options.theme = theme;
      });
    });
  });

  // Reduce motion can be toggled while the app runs; cursorBlink is only read at terminal creation.
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotion.addEventListener('change', function () {
    var blink = !reducedMotion.matches;
    App.tasks.forEach(function (task) {
      task.terminal.options.cursorBlink = blink;
      (task.subTerminals || []).forEach(function (sub) {
        if (sub && sub.terminal) sub.terminal.options.cursorBlink = blink;
      });
    });
    var pr = window.PrReview;
    [pr && pr.chatTerminal, pr && pr.implTerminal].forEach(function (rt) {
      if (rt) rt.terminal.options.cursorBlink = blink;
    });
  });

  // ---- File Viewer (C1) — renders inline in the diff panel ----

  // ---- File Browser (extracted to file-browser.js) ----
  App.loadFileTree = FileBrowser.loadFileTree;

  App.doProjectSearch = FileBrowser.doProjectSearch;

  // ---- Feature panels (extracted to history-panel.js) ----
  App.loadHistory = HistoryPanel.loadHistory;

  // ---- Global tab reload (called by PRPanel.reloadActiveTab) ----
  window._reloadDiffTab = function (tab, wt) {
    if (tab === 'files') App.loadFileTree(wt);
    else if (tab === 'history') App.loadHistory(wt);
    else if (tab === 'search') App.doProjectSearch(wt);
    else if (tab === 'plan') { PlanPanel.setWorktree(wt); PlanPanel.load(); }
    else if (tab === 'devloop') { DevLoopPanel.setWorktree(wt); DevLoopPanel.renderActiveView(); }
  };

  App.escHtml = AppUtils.escHtml;

  // ---- Sidebar toggle & manual resize ----
  App.DEFAULT_SIDEBAR_WIDTH = 256;

  App.MIN_SIDEBAR_WIDTH = 140;
  App.MAX_SIDEBAR_RATIO = 0.4;

  App.btnSidebarToggle.addEventListener('click', App.toggleSidebar);

  // Drag handle on right edge of sidebar for manual resize
  App.sidebarResizeHandle = document.createElement('div');

  App.sidebarResizeHandle.className = 'sidebar-resize-handle';
  App.sidebar.appendChild(App.sidebarResizeHandle);

  (function () {
    var dragging = false;
    var startX = 0;
    var startWidth = 0;

    App.setSidebarWidth = function (w) {
      App.sidebar.classList.remove('collapsed', 'expanded');
      AppState.sidebarCollapsed = false;
      App.sidebar.style.width = w + 'px';
      App.sidebar.style.minWidth = w + 'px';
      App.syncSidebarToggle();
    };

    App.sidebarResizeHandle.addEventListener('mousedown', function (e) {
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startWidth = App.sidebar.getBoundingClientRect().width;
      App.sidebarResizeHandle.classList.add('active');
      App.sidebar.classList.add('resizing');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    });

    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var newWidth = startWidth + (e.clientX - startX);
      var maxWidth = window.innerWidth * App.MAX_SIDEBAR_RATIO;
      newWidth = Math.max(App.MIN_SIDEBAR_WIDTH, Math.min(newWidth, maxWidth));
      App.setSidebarWidth(newWidth);
    });

    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      App.sidebarResizeHandle.classList.remove('active');
      App.sidebar.classList.remove('resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      App.refitTerminals();
    });

    A11y.splitter(App.sidebarResizeHandle, {
      label: 'Resize sidebar',
      min: function () { return App.MIN_SIDEBAR_WIDTH; },
      max: function () { return window.innerWidth * App.MAX_SIDEBAR_RATIO; },
      get: function () { return App.sidebar.getBoundingClientRect().width; },
      set: App.setSidebarWidth,
      commit: function () { App.refitTerminals(); },
    });
  })();

  // ---- Init ----
  AppState.repoPath = await window.klaus.repo.get();
  // Always show the app — the project-switcher's `+` button is the canonical
  // way to add a repo. The old "Select Repository" splash blocked startup;
  // the empty task list + project picker handle the no-project first-run fine.
  App.showApp();

  window._addWorktreeToSidebar = App.addWorktreeToSidebar;

  document.addEventListener('klaussy:default-agent-changed', App.refreshWorktreeAgentButtons);

  App.formatAge = AppUtils.formatAge;

  // ---- New Task (modal) ----
  App.modalOverlay = document.getElementById('modal-overlay');

  App.modalInput = document.getElementById('modal-input');
  App.modalError = document.getElementById('modal-error');
  App.modalCreate = document.getElementById('modal-create');
  App.modalCancel = document.getElementById('modal-cancel');
  App.existingSessionSelect = document.getElementById('existing-session-select');
  // Searchable dropdown over the resume-session picker (the select stays the
  // source of truth; populateExistingSessions keeps rewriting its <option>s).
  if (window.SearchableSelect) {
    window.SearchableSelect.enhance(App.existingSessionSelect, {
      placeholder: 'Pick a session…',
      searchPlaceholder: 'Search sessions…',
    });
  }
  App.modalRepoRow = document.getElementById('modal-repo-row');
  App.modalRepoPathEl = document.getElementById('modal-repo-path');
  App.modalRepoBrowseBtn = document.getElementById('btn-modal-repo-browse');
  App.modalRepoRecentsBtn = document.getElementById('btn-modal-repo-recents');
  App.modalRepoRecentsList = document.getElementById('modal-repo-recents-list');
  App.multiRepoRow = document.getElementById('modal-multirepo-row');
  App.multiRepoRowsEl = document.getElementById('modal-multirepo-rows');
  App.multiRepoAddBtn = document.getElementById('btn-modal-multirepo-add');
  App.modalTabs = document.querySelectorAll('.modal-tab');
  App.tabContents = document.querySelectorAll('.tab-content');
  App.activeTab = 'new';
  App.selectedMode = 'claude';
  App.selectedBaseBranch = '';

  // True only once the user deliberately picks a base branch. Since the combobox
  // is pre-filled with the default branch, this flag disambiguates "no name" as
  // "name required" rather than "continue default" (which usually fails anyway).
  App.baseBranchUserPicked = false;

  // Shell selector
  App.shellOptions = document.querySelectorAll('.shell-option');

  App.shellOptions.forEach(function (btn) {
    btn.addEventListener('click', function () {
      App.selectedMode = btn.dataset.shell;
      // Record a deliberate pick so resuming an existing session can override
      // its original agent (triggering a cross-agent handoff) only when the
      // user actually chose a different one — not just from the default.
      App.shellUserPicked = true;
      App.shellOptions.forEach(function (b) { b.classList.toggle('active', b === btn); });
      // If they picked an agent whose CLI isn't installed, offer to set it up
      // now instead of letting the eventual spawn fail with "command not found".
      if (window.agentSetup) window.agentSetup.checkAndPrompt(App.selectedMode);
    });
  });

  // "Open session in new window" — always visible; pre-checked when this
  // window is crowded (3+ open tasks).
  App.windowSelector = document.getElementById('window-selector');

  App.openNewWindowCheck = document.getElementById('open-new-window-check');

  // Tab switching
  App.modalBaseSelect = document.getElementById('modal-base-branch');

  App.baseBranchData = []; // [{ localName, isRemote, ... }]
  App.baseBranchDefault = ''; // pre-selected branch (dev > main > master fallback)

  App.modalTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      App.activeTab = tab.dataset.tab;
      App.modalTabs.forEach(function (t) { t.classList.toggle('active', t === tab); });
      App.tabContents.forEach(function (c) { c.classList.toggle('active', c.id === 'tab-' + App.activeTab); });
      App.modalError.textContent = '';
      App.clearFieldFlags();
      App.syncCreateButtonLabel();
      App.syncShellHighlight();
      if (App.activeTab === 'new') {
        setTimeout(function () { App.modalInput.focus(); }, 50);
      }
    });
  });

  // Clear the name field's required-ring (and stale error) as soon as the
  // user starts typing a name.
  App.modalInput.addEventListener('input', function () {
    App.modalInput.classList.remove('modal-field-invalid');
    if (App.modalError) App.modalError.textContent = '';
  });

  // Primary base-branch select — lives inline in the source-repo row, same
  // style/behavior as the extra repo rows' selects. Change = a deliberate
  // pick (drives the "continue this branch" no-name flow).
  if (App.modalBaseSelect) {
    App.modalBaseSelect.addEventListener('change', function () {
      App.selectedBaseBranch = App.modalBaseSelect.value;
      App.baseBranchUserPicked = true;
      App.modalBaseSelect.classList.remove('modal-field-invalid');
      if (App.modalError) App.modalError.textContent = '';
    });
    // Searchable dropdown over the base-branch picker (branch lists get long).
    // It mirrors the select's `hidden` toggle, so it stays invisible until
    // branches load.
    if (window.SearchableSelect) {
      window.SearchableSelect.enhance(App.modalBaseSelect, {
        className: 'ss-base-branch',
        placeholder: 'Base branch',
        searchPlaceholder: 'Search branches…',
      });
    }
  }

  // Discovery promises, cached per modal-open so toggling a dropdown doesn't
  // re-crawl the FS / re-shell `git worktree list`. Reset in showModal; the repos
  // cache is also invalidated when a discovered repo is adopted into Projects.
  App.discoverReposCache = null;

  App.discoverWorktreesCache = null;

  // Recently-pushed GitHub repos for the source-repo dropdown. Degrades to an
  // empty list when gh is missing/unauthed/offline — the section just doesn't
  // render, the rest of the dropdown is unaffected.
  App.recentGhReposCache = null;

  // ---- Existing sessions (Existing Session tab) -----------------------------
  // A session is ONE unit spanning any number of repos. Worktrees under
  // ~/klaussy/sessions/<name>/ group by folder; legacy ones group by branch in "Other worktrees".
  App.existingSessionsMap = {}; // option value -> [{ path, branch, repoName, active }]

  App.SESSION_DIR_RE = /\/klaussy\/sessions\/([^/]+)\//;

  // ---- Manage Sessions (sidebar) --------------------------------------------
  // Per-session Delete: warns ALL work is lost, closes terminals, then removes
  // the worktrees and session folder (delete-session IPC). Branches are kept.
  App.sessionsModalOverlay = document.getElementById('sessions-modal-overlay');

  App.sessionsModalList = document.getElementById('sessions-modal-list');
  App.btnManageSessions = document.getElementById('btn-manage-sessions');
  App.sessionsModalClose = document.getElementById('sessions-modal-close');

  // Typed confirmation: the Delete button stays disabled until the user
  // types "delete". Returns a promise resolving true (confirmed) / false.
  App.confirmDeleteSession = (function () {
    var overlay = document.getElementById('delete-session-overlay');
    var titleEl = document.getElementById('delete-session-title');
    var listEl = document.getElementById('delete-session-list');
    var input = document.getElementById('delete-session-input');
    var btnCancel = document.getElementById('delete-session-cancel');
    var btnConfirm = document.getElementById('delete-session-confirm');
    var resolver = null;

    function close(result) {
      overlay.style.display = 'none';
      if (resolver) {
        var r = resolver;
        resolver = null;
        r(result);
      }
    }
    btnCancel.addEventListener('click', function () { close(false); });
    btnConfirm.addEventListener('click', function () {
      if (!btnConfirm.disabled) close(true);
    });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(false);
    });
    input.addEventListener('input', function () {
      btnConfirm.disabled = input.value.trim().toLowerCase() !== 'delete';
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !btnConfirm.disabled) close(true);
      if (e.key === 'Escape') close(false);
    });

    return function (name, wts) {
      return new Promise(function (resolve) {
        resolver = resolve;
        titleEl.textContent = 'Delete session "' + name + '"?';
        listEl.innerHTML = wts.map(function (w) {
          return '<div class="delete-session-item"><span class="delete-session-repo">' + App.escHtml(w.repoName) + '</span>'
            + '<span class="delete-session-path">' + App.escHtml(w.path) + '</span></div>';
        }).join('');
        input.value = '';
        btnConfirm.disabled = true;
        overlay.style.display = 'flex';
        setTimeout(function () { input.focus(); }, 50);
      });
    };
  })();

  App.btnManageSessions.addEventListener('click', function () {
    App.sessionsModalOverlay.style.display = 'flex';
    App.renderSessionsModalList();
  });
  App.sessionsModalClose.addEventListener('click', function () {
    App.sessionsModalOverlay.style.display = 'none';
  });
  App.sessionsModalOverlay.addEventListener('click', function (e) {
    if (e.target === App.sessionsModalOverlay) App.sessionsModalOverlay.style.display = 'none';
  });

  // Source-repo Browse: native Finder via browse-directory IPC. addProject
  // validates the folder is a git repo (offers git init if not) and persists
  // it into config.projects so it shows in recents next time.
  App.modalRepoBrowseBtn.addEventListener('click', async function () {
    var dir = await window.klaus.repo.browseDirectory();
    if (!dir) return;
    var added = await window.klaus.repo.addProject(dir);
    if (!added) return;
    App.applyRepoSwitch(added.path);
  });

  App.bindRecentsDropdown(App.modalRepoRecentsBtn, App.modalRepoRecentsList, {
    loadItems: function () { return App.buildRepoPickerSections(); },
    onPick: function (p, info) {
      if (info && info.kind === 'github-clone') {
        // Not on disk yet: clone into the default projects dir, then switch.
        if (App.modalRepoPathEl) {
          App.modalRepoPathEl.textContent = 'Cloning ' + p.replace(/^gh:/, '') + '…';
          App.modalRepoPathEl.title = '';
        }
        var restoreRepoLabel = function () {
          if (App.modalRepoPathEl) {
            App.modalRepoPathEl.textContent = AppState.repoPath || 'No repo selected';
            App.modalRepoPathEl.title = AppState.repoPath || '';
          }
        };
        App.cloneGithubPick(p, function (localPath) {
          window.klaus.repo.switchProject(localPath).then(function () {
            App.applyRepoSwitch(localPath);
          }).catch(function (e) {
            console.error('[switch-project]', e);
            restoreRepoLabel();
            window.toast.error('Cloned, but could not switch to ' + localPath);
          });
        }, restoreRepoLabel);
        return;
      }
      // Every other section is a real git repo on disk — just switch.
      window.klaus.repo.switchProject(p).then(function () { App.applyRepoSwitch(p); });
    },
    emptyText: 'No repos found',
  });

  // ---- Multi-repo rows ------------------------------------------------------
  // The "+" bar appends a repo-picker row like the source-repo one. On submit the
  // branch + worktree naming fans out to every picked row (independent tasks).
  App.additionalRepoRows = []; // [{ el, pathEl, path, name }]

  // In-flight clones from a row's dropdown; submit is blocked while > 0 so a
  // picked repo can't be silently missing from the fan-out. Stamped with the
  // modal session so a late-finishing clone doesn't write to the wrong rows.
  App.pendingRepoClones = 0;

  App.modalSession = 0;

  App.multiRepoAddBtn.addEventListener('click', function () { App.addRepoRow(); });

  // Source-repo drag-and-drop fallback. Drop a folder onto the row to
  // switch the active repo — same path as the Browse button.
  if (App.modalRepoRow) {
    ['dragenter', 'dragover'].forEach(function (evt) {
      App.modalRepoRow.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        App.modalRepoRow.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      App.modalRepoRow.addEventListener(evt, function (e) {
        e.preventDefault(); e.stopPropagation();
        App.modalRepoRow.classList.remove('drag-over');
      });
    });
    App.modalRepoRow.addEventListener('drop', async function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      var p = window.klaus.fs.getPathForFile(file);
      if (!p) return;
      var added = await window.klaus.repo.addProject(p);
      if (!added) return;
      App.applyRepoSwitch(added.path);
    });
  }

  App.btnNewTask.addEventListener('click', App.showModal);
  App.modalCreate.addEventListener('click', App.submitModal);
  App.modalCancel.addEventListener('click', App.hideModal);
  // Backdrop-dismiss only when BOTH press and release land on the overlay.
  // Tracking just the click target wrongly dismisses on popover-close or a
  // text-selection drag that ends on the backdrop.
  var modalMouseDownTarget = null;
  App.modalOverlay.addEventListener('mousedown', function (e) {
    modalMouseDownTarget = e.target;
  });
  App.modalOverlay.addEventListener('click', function (e) {
    if (e.target === App.modalOverlay && modalMouseDownTarget === App.modalOverlay) {
      App.hideModal();
    }
    modalMouseDownTarget = null;
  });
  App.modalInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') App.submitModal();
    if (e.key === 'Escape') App.hideModal();
  });

  // ---- Terminal, Sidebar, Layout (extracted to terminal-manager.js, sidebar-manager.js) ----
  App.addTaskToUI = TerminalManager.addTaskToUI;

  App.removeTaskFromUI = TerminalManager.removeTaskFromUI;
  App.switchToTask = TerminalManager.switchToTask;
  App.rewireTerminal = TerminalManager.rewireTerminal;
  App.currentLayout = TerminalManager.currentLayout;
  App.fitAllTerminals = TerminalManager.fitAllTerminals;
  App.zoomIn = TerminalManager.zoomIn;
  App.zoomOut = TerminalManager.zoomOut;
  App.zoomReset = TerminalManager.zoomReset;
  App.updateSidebarItem = Sidebar.updateItem;
  App.updateSidebarMode = Sidebar.updateMode;
  App.showResumeButton = Sidebar.showResumeButton;
  App.showUnreadBadge = Sidebar.showUnreadBadge;
  App.hideUnreadBadge = Sidebar.hideUnreadBadge;

  // Expose context menu builder for terminal-manager
  window._showContextMenu = App.showContextMenu;

  document.addEventListener('keydown', function (e) {
    if (AppUtils.isNamedShortcut(e, 'diff')) {
      e.preventDefault();
      App.btnDiff.click();
    }
    if (AppUtils.isNamedShortcut(e, 'reopenTab')) {
      e.preventDefault();
      App.reopenClosedTask();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (AppUtils.isNamedShortcut(e, 'palette')) {
      if (App.shouldInlineEdit(e)) {
        // Let Monaco's own Cmd+K binding fire — we're just yielding here. If
        // Monaco's binding doesn't catch it for some reason (out-of-date focus
        // state), start inline-edit explicitly.
        var ed = window.FileBrowser && window.FileBrowser.getActiveEditor
          && window.FileBrowser.getActiveEditor();
        if (ed && window.InlineEdit && window.InlineEdit.start) {
          e.preventDefault();
          window.InlineEdit.start(ed);
        }
        return;
      }
      e.preventDefault();
      App.showCommandPalette();
    }
    if (AppUtils.isNamedShortcut(e, 'quickOpen')) {
      e.preventDefault();
      if (window.QuickOpen) window.QuickOpen.show();
    }
    if (AppUtils.isNamedShortcut(e, 'slash')) {
      e.preventDefault();
      if (window.Dialogs && Dialogs.showSlashLauncher) Dialogs.showSlashLauncher();
    }
  });

  // Invalidate QuickOpen's file cache when the active worktree changes —
  // otherwise stale results for one worktree show up after switching tasks.
  window.addEventListener('load-file-tree', function () {
    if (window.QuickOpen) window.QuickOpen.invalidate();
  });

  // ---- Phase G: PR review takeover ----

  App.prReviewRoot = document.getElementById('pr-review-root');

  App.terminalArea = document.getElementById('terminal-area');
  App.diffPanelEl = document.getElementById('diff-panel');
  App.btnOpenFolder = document.getElementById('btn-open-folder');
  if (App.btnOpenFolder) {
    App.btnOpenFolder.addEventListener('click', function () { App.openFolderAsTask(App.defaultAgent()); });
  }

  // ---- Broadcast command bar logic ----
  var broadcastInput = document.getElementById('broadcast-input');
  var broadcastSend = document.getElementById('btn-broadcast-send');
  var broadcastClose = document.getElementById('btn-broadcast-close');
  var broadcastToggle = document.getElementById('broadcast-toggle');
  var broadcastBar = document.getElementById('broadcast-bar');
  var broadcastGrip = document.getElementById('btn-broadcast-grip');
  var broadcastPlacementBtn = document.getElementById('btn-broadcast-placement');
  var broadcastDock = document.getElementById('broadcast-dock');
  var broadcastFloatHome = broadcastBar ? broadcastBar.parentNode : null;

  var broadcastExpanded = false;
  try { broadcastExpanded = localStorage.getItem('broadcastExpanded') === '1'; } catch (e) {}
  var broadcastPlacement = 'sidebar';
  // Fractions of the floating home's size, so a dragged bar keeps its spot when the terminal area resizes.
  var broadcastPos = null;
  try { broadcastPos = JSON.parse(localStorage.getItem('broadcastPos') || 'null'); } catch (e) {}

  function normalizePlacement(v) { return v === 'floating' ? 'floating' : 'sidebar'; }

  function openBroadcastTargets() {
    var targets = [];
    AppState.tasks.forEach(function (task) {
      if (task.alive !== false) targets.push({ id: task.id, subId: undefined });
      window.TerminalManager.getLiveSubIds(task.id).forEach(function (subId) {
        targets.push({ id: task.id, subId: subId });
      });
    });
    return targets;
  }

  function applyBroadcastPos() {
    var els = [broadcastBar, broadcastToggle];
    var home = broadcastFloatHome;
    if (!broadcastPos || broadcastPlacement !== 'floating' || !home) {
      els.forEach(function (el) {
        if (!el) return;
        el.classList.remove('dragged');
        el.style.left = '';
        el.style.top = '';
      });
      return;
    }
    var w = home.clientWidth, h = home.clientHeight;
    els.forEach(function (el) {
      if (!el) return;
      el.classList.add('dragged');
      var left = Math.max(0, Math.min(broadcastPos.x * w, w - el.offsetWidth));
      var top = Math.max(0, Math.min(broadcastPos.y * h, h - el.offsetHeight));
      el.style.left = left + 'px';
      el.style.top = top + 'px';
    });
  }

  function saveBroadcastPos(pos) {
    broadcastPos = pos;
    try {
      if (pos) localStorage.setItem('broadcastPos', JSON.stringify(pos));
      else localStorage.removeItem('broadcastPos');
    } catch (e) {}
    applyBroadcastPos();
  }

  function updateBroadcastUI() {
    if (!broadcastBar) return;
    var docked = broadcastPlacement === 'sidebar';
    var home = docked ? broadcastDock : broadcastFloatHome;
    if (home && broadcastBar.parentNode !== home) home.appendChild(broadcastBar);
    broadcastBar.classList.toggle('docked', docked);
    if (broadcastPlacementBtn) {
      var label = docked ? 'Float broadcast bar over the terminals' : 'Dock broadcast bar in the sidebar';
      broadcastPlacementBtn.title = docked ? 'Float over the terminals' : 'Dock in the sidebar';
      broadcastPlacementBtn.setAttribute('aria-label', label);
      broadcastPlacementBtn.firstElementChild.innerHTML = docked ? '&#8599;' : '&#8676;';
    }

    var hasTerminals = AppState.tasks.size > 0;
    if (broadcastDock) broadcastDock.hidden = !(docked && hasTerminals);
    if (!hasTerminals) {
      broadcastBar.classList.add('hidden');
      if (broadcastToggle) broadcastToggle.classList.add('hidden');
      return;
    }
    refreshBroadcastCount();
    var showBar = docked || broadcastExpanded;
    broadcastBar.classList.toggle('hidden', !showBar);
    if (broadcastToggle) broadcastToggle.classList.toggle('hidden', docked || broadcastExpanded);
    applyBroadcastPos();
  }

  // The placeholder doubles as a preview of how many terminals one Enter reaches.
  function refreshBroadcastCount() {
    if (!broadcastInput) return;
    var n = openBroadcastTargets().length;
    broadcastInput.placeholder = 'Send to ' + n + ' ' + (n === 1 ? 'terminal' : 'terminals');
  }

  function setBroadcastExpanded(expanded) {
    var hadFocus = broadcastBar && broadcastBar.contains(document.activeElement);
    broadcastExpanded = expanded;
    try { localStorage.setItem('broadcastExpanded', expanded ? '1' : '0'); } catch (e) {}
    updateBroadcastUI();
    if (expanded && broadcastInput) broadcastInput.focus();
    // Collapsing hides the bar, so hand focus to the pill that reopens it.
    else if (!expanded && hadFocus && broadcastToggle && !broadcastToggle.classList.contains('hidden')) broadcastToggle.focus();
  }

  // reveal is for a user switching to floating; the boot load replays the pref and keeps the saved collapse state.
  function setBroadcastPlacement(placement, reveal) {
    broadcastPlacement = normalizePlacement(placement);
    if (reveal && broadcastPlacement === 'floating') {
      broadcastExpanded = true;
      try { localStorage.setItem('broadcastExpanded', '1'); } catch (e) {}
    }
    updateBroadcastUI();
  }

  async function sendBroadcast() {
    var val = broadcastInput.value.trim();
    if (!val) return;

    var targets = openBroadcastTargets();
    if (targets.length === 0) {
      window.toast.error('No open terminals to broadcast to');
      return;
    }

    broadcastInput.value = '';
    targets.forEach(function (t) {
      if (t.subId === undefined) window.klaus.terminal.write(t.id, val + '\r');
      else window.klaus.terminal.write(t.id, val + '\r', t.subId);
    });
    window.toast.success('Broadcasted command to ' + targets.length + ' ' + (targets.length === 1 ? 'terminal' : 'terminals'));
  }

  if (broadcastInput && broadcastSend) {
    broadcastInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendBroadcast();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (broadcastPlacement === 'floating') {
          setBroadcastExpanded(false);
        } else {
          var active = AppState.activeTaskId != null ? AppState.tasks.get(AppState.activeTaskId) : null;
          if (active && active.terminal) active.terminal.focus();
          else if (broadcastPlacementBtn) broadcastPlacementBtn.focus();
        }
      }
    });
    // Ptys can exit between tab changes, so recount when the user comes back to the box.
    broadcastInput.addEventListener('focus', refreshBroadcastCount);
    broadcastSend.addEventListener('click', function (e) {
      e.stopPropagation();
      sendBroadcast();
    });
  }
  if (broadcastToggle) {
    broadcastToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      setBroadcastExpanded(true);
    });
  }
  if (broadcastClose) {
    broadcastClose.addEventListener('click', function (e) {
      e.stopPropagation();
      setBroadcastExpanded(false);
    });
  }
  if (broadcastPlacementBtn) {
    broadcastPlacementBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var next = broadcastPlacement === 'sidebar' ? 'floating' : 'sidebar';
      setBroadcastPlacement(next, true);
      // Reparenting drops focus; keep it on the button that just moved, unless it moved into a collapsed sidebar.
      if (broadcastPlacementBtn.offsetParent) {
        broadcastPlacementBtn.focus();
      } else {
        var sidebarToggle = document.getElementById('btn-sidebar-toggle');
        if (sidebarToggle) sidebarToggle.focus();
        window.toast.info('Broadcast docked in the sidebar. Show the sidebar to use it.');
      }
      window.klaus.ui.setPreferences({ broadcastPlacement: next }).then(function (res) {
        if (res && res.error) window.toast.error('Could not save broadcast bar position: ' + res.error);
      }).catch(function (err) {
        window.toast.error('Could not save broadcast bar position: ' + ((err && err.message) || err));
      });
    });
  }

  if (broadcastGrip && broadcastFloatHome) {
    var drag = null;
    var posFromRect = function (left, top) {
      var w = broadcastFloatHome.clientWidth || 1, h = broadcastFloatHome.clientHeight || 1;
      return { x: left / w, y: top / h };
    };
    // Measured from rects because offsetLeft ignores the centering transform on an undragged bar.
    var barOffset = function () {
      var bar = broadcastBar.getBoundingClientRect(), home = broadcastFloatHome.getBoundingClientRect();
      return { left: bar.left - home.left, top: bar.top - home.top };
    };
    broadcastGrip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || broadcastPlacement !== 'floating') return;
      e.preventDefault();
      // preventDefault blocks the default focus, and the arrow keys need the grip focused after a drag.
      broadcastGrip.focus();
      var barRect = broadcastBar.getBoundingClientRect();
      drag = { dx: e.clientX - barRect.left, dy: e.clientY - barRect.top, moved: false };
      broadcastGrip.setPointerCapture(e.pointerId);
    });
    broadcastGrip.addEventListener('pointermove', function (e) {
      if (!drag) return;
      drag.moved = true;
      var homeRect = broadcastFloatHome.getBoundingClientRect();
      broadcastPos = posFromRect(e.clientX - homeRect.left - drag.dx, e.clientY - homeRect.top - drag.dy);
      applyBroadcastPos();
    });
    var endDrag = function () {
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      // A click with no movement must not pin a centered bar.
      if (!moved) return;
      // Save the clamped spot, not the raw pointer one, so a drag past the edge doesn't persist off-screen.
      var o = barOffset();
      saveBroadcastPos(posFromRect(o.left, o.top));
    };
    broadcastGrip.addEventListener('pointerup', endDrag);
    broadcastGrip.addEventListener('pointercancel', endDrag);
    broadcastGrip.addEventListener('lostpointercapture', endDrag);
    broadcastGrip.addEventListener('dblclick', function () { saveBroadcastPos(null); });
    broadcastGrip.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 60 : 20;
      var moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (e.key === 'Home') {
        e.preventDefault();
        saveBroadcastPos(null);
        if (window.A11y) window.A11y.announce('Broadcast bar re-centered');
      } else if (moves[e.key]) {
        e.preventDefault();
        var m = moves[e.key];
        var o = barOffset();
        broadcastPos = posFromRect(o.left + m[0], o.top + m[1]);
        applyBroadcastPos();
        // Re-read after the clamp so a nudge past the edge isn't saved off-screen.
        o = barOffset();
        saveBroadcastPos(posFromRect(o.left, o.top));
        if (window.A11y) window.A11y.announce('Broadcast bar moved');
      }
    });
    // The terminal area also narrows without a window resize (sidebar drag, diff panel), so watch it directly.
    new ResizeObserver(applyBroadcastPos).observe(broadcastFloatHome);
  }

  window.klaus.ui.getPreferences().then(function (prefs) {
    setBroadcastPlacement(prefs && prefs.broadcastPlacement);
  }).catch(function (err) {
    console.warn('[broadcast] could not load placement pref, staying docked:', err);
  });
  window.klaus.ui.onPreferencesChanged(function (prefs) {
    if (prefs.broadcastPlacement !== undefined && normalizePlacement(prefs.broadcastPlacement) !== broadcastPlacement) {
      setBroadcastPlacement(prefs.broadcastPlacement, true);
    }
  });

  window.BroadcastBar = {
    update: updateBroadcastUI,
    expand: function () { setBroadcastExpanded(true); },
    collapse: function () { setBroadcastExpanded(false); }
  };
  updateBroadcastUI();

  App.btnRunApp = document.getElementById('btn-run-app');
  if (App.btnRunApp) {
    App.btnRunApp.addEventListener('click', function () {
      if (typeof window.runApp === 'function') window.runApp();
    });
  }

  App.btnTreeCollapse = document.getElementById('btn-tree-collapse');
  if (App.btnTreeCollapse) {
    var filesTabContent = document.getElementById('files-tab-content');
    var TREE_COLLAPSED_KEY = 'klaussy.fileTreeCollapsed';
    // Restore on load — user's preference sticks across sessions.
    if (localStorage.getItem(TREE_COLLAPSED_KEY) === '1') {
      filesTabContent.classList.add('tree-collapsed');
      App.btnTreeCollapse.textContent = '▸';
      App.btnTreeCollapse.title = 'Show file tree';
      App.btnTreeCollapse.setAttribute('aria-expanded', 'false');
    }
    App.btnTreeCollapse.addEventListener('click', function () {
      var collapsed = filesTabContent.classList.toggle('tree-collapsed');
      App.btnTreeCollapse.textContent = collapsed ? '▸' : '▾';
      App.btnTreeCollapse.title = collapsed ? 'Show file tree' : 'Collapse file tree';
      App.btnTreeCollapse.setAttribute('aria-expanded', String(!collapsed));
      localStorage.setItem(TREE_COLLAPSED_KEY, collapsed ? '1' : '0');
    });
  }

  App.btnReviewPr = document.getElementById('btn-review-pr');
  App.prReviewMounted = false;

  if (App.btnReviewPr) {
    App.btnReviewPr.addEventListener('click', function () { App.showPrPicker(); });
  }

  // Exposed for pr-review.js to call when main clears state.
  window.exitPrReviewMode = App.exitPrReviewMode;
  // Exposed for the agents-panel router so "Open" on a PR-related agent can
  // remount the review surface without re-fetching the picker.
  window.enterPrReviewMode = App.enterPrReviewMode;

  // G5: when "Check out locally" finishes in main, pick up the new task in
  // the main window (pop-out closes itself via the null state broadcast).
  window.klaus.pr.onCheckoutReady(function (task) {
    if (!task || typeof task.id !== 'number') return;
    App.addTaskToUI(task);
  });

  // A backgrounded PR-implement run wants attention (finished / errored /
  // paused after a turn while no surface was attached). Toast it so the user
  // knows to reopen the PR — works from any view, even the tasks layout.
  if (window.klaus.pr.onImplementAttention) {
    window.klaus.pr.onImplementAttention(function (ev) {
      if (!ev || !window.toast) return;
      var pr = ev.prNumber ? ('PR #' + ev.prNumber) : 'A PR';
      if (ev.status === 'error') {
        window.toast.warn(pr + ': background implement run hit an error — reopen the PR to view');
      } else if (ev.status === 'cancelled') {
        window.toast.info(pr + ': background implement run was cancelled');
      } else if (ev.status === 'paused') {
        window.toast.info(pr + ': implement agent finished a turn and may need your input — reopen the PR');
      } else {
        window.toast.success(pr + ': background implement run finished — reopen the PR to review');
      }
    });
  }

  if (window.klaus.pr.onImplementPushed) {
    window.klaus.pr.onImplementPushed(function (ev) {
      if (!ev || !window.toast) return;
      var pr = ev.prNumber ? ('PR #' + ev.prNumber) : 'A PR';
      if (ev.result && ev.result.error) window.toast.warn(pr + ': Implement all committed, but the push failed — reopen the PR to retry');
      else window.toast.success(pr + ': Implement all pushed to the PR branch');
    });
  }

  // Keep the main-window panel visibility in sync with main-process state
  // changes (e.g. the pop-out's "pop back in" button clears popout → we want
  // the main panel mounted again; prReviewClose from anywhere unmounts us).
  window.klaus.pr.onReviewState(function (state) {
    if (!state) {
      App.exitPrReviewMode();
    } else if (!state.popped) {
      // No pop-out → panel should be mounted.
      if (!App.prReviewMounted) App.enterPrReviewMode();
    } else {
      // Popped out → hide the main-window panel so both surfaces don't show
      // the same thing. Keep state in main; remount on pop-in.
      if (App.prReviewMounted) {
        window.PrReview.unmount();
        App.prReviewRoot.style.display = 'none';
        App.terminalArea.style.display = '';
        if (App.diffPanelEl) App.diffPanelEl.style.display = App.diffPanelEl.dataset.prevDisplay || '';
        App.prReviewMounted = false;
      }
    }
  });

  // Task rename and reorder extracted to sidebar-manager.js

  // ---- About Dialog (A7) ----

  App.showAboutDialog = Dialogs.showAbout;

  App.showLogViewer = Dialogs.showLog;

  // View → How to use Maussian menu item routes here.
  if (window.klaus.ui.onShowHowToUse) {
    window.klaus.ui.onShowHowToUse(function () { Dialogs.showHowToUse(); });
  }
  if (window.klaus.ui.onShowFeedback) {
    window.klaus.ui.onShowFeedback(function () { Dialogs.openFeedback(); });
  }
  if (window.klaus.ui.onShowLogs) {
    window.klaus.ui.onShowLogs(function () { Dialogs.showLog(); });
  }
  if (window.klaus.ui.onShowSkills) {
    window.klaus.ui.onShowSkills(function () { Dialogs.showSkills(); });
  }
  if (window.klaus.ui.onShowMemory) {
    window.klaus.ui.onShowMemory(function () { Dialogs.showMemory(); });
  }
  if (window.klaus.ui.onShowMcp) {
    window.klaus.ui.onShowMcp(function () { Dialogs.showMcpServers(); });
  }
  if (window.klaus.ui.onShowPlugins) {
    window.klaus.ui.onShowPlugins(function () { Dialogs.showPlugins(); });
  }
  if (window.klaus.ui.onShowShortcuts) {
    window.klaus.ui.onShowShortcuts(function () { Dialogs.showShortcuts(); });
  }
  if (window.klaus.ui.onShowGhAccounts) {
    window.klaus.ui.onShowGhAccounts(function () { Dialogs.showGhAccounts(); });
  }

  // Probe gh + claude on startup (silent if everything's set up). Stays out
  // of the way for steady-state users; only first-runs / broken setups see
  // the dialog. Manual invocation also available via the command palette.
  // After an upgrade from Klaussy, the one-time rename card goes first.
  setTimeout(function () {
    Dialogs.showRenameNotice().then(function () { Dialogs.checkAndPromptDeps(); });
  }, 800);

  // Empty-state CTA: "Add a worktree" opens the same modal as the sidebar's
  // `+` New Task button, whose Browse/drag/recents flow lets you pick a repo
  // even before any project is added. Empty-state dashboard card handlers:
  var cardDevLoop = document.getElementById('card-dev-loop');
  var cardNewSession = document.getElementById('card-new-session');
  var cardOpenFolder = document.getElementById('card-open-folder');
  var cardReviewPr = document.getElementById('card-review-pr');

  App.modalDevLoopCheck = document.getElementById('modal-devloop-check');
  App.modalDevLoopFields = document.getElementById('modal-devloop-fields');
  App.modalDevLoopPrompt = document.getElementById('modal-devloop-prompt');
  App.modalPermissionsCheck = document.getElementById('modal-permissions-check');

  // Task definitions usually arrive as prose plus the screenshots they refer
  // to, so this field takes attachments the same way the action modal does.
  if (App.modalDevLoopFields && window.AttachmentInput) {
    App.devLoopAttachments = window.AttachmentInput.create({
      dropZone: App.modalDevLoopFields,
      pasteFrom: App.modalDevLoopPrompt,
      listEl: document.getElementById('modal-devloop-file-list'),
      displayEl: document.getElementById('modal-devloop-file-display'),
      errorEl: document.getElementById('modal-devloop-file-error'),
      fileInput: document.getElementById('modal-devloop-file-input'),
      pickButton: document.getElementById('modal-devloop-file-btn'),
    });
  }

  if (App.modalDevLoopCheck && App.modalDevLoopFields) {
    App.modalDevLoopCheck.addEventListener('change', function () {
      var isChecked = App.modalDevLoopCheck.checked;
      App.modalDevLoopFields.style.display = isChecked ? 'block' : 'none';
      if (isChecked && App.modalDevLoopPrompt) {
        if (App.modalCreate) App.modalCreate.textContent = 'Start Full Dev Loop';
      } else {
        if (App.modalCreate) App.modalCreate.textContent = 'Create';
      }
    });
  }

  if (cardDevLoop) {
    cardDevLoop.addEventListener('click', function () {
      if (AppState.activeTaskId && window.ActionModal && window.ActionModal.run) {
        window.ActionModal.run(AppState.activeTaskId, 'rest-of-the-owl');
      } else {
        App.btnNewTask.click();
        if (App.modalDevLoopCheck) {
          App.modalDevLoopCheck.checked = true;
          App.modalDevLoopCheck.dispatchEvent(new Event('change'));
        }
      }
    });
  }
  if (cardNewSession) {
    cardNewSession.addEventListener('click', function () {
      App.btnNewTask.click();
    });
  }
  if (cardOpenFolder) {
    cardOpenFolder.addEventListener('click', function () {
      App.openFolderAsTask(App.defaultAgent());
    });
  }
  if (cardReviewPr) {
    cardReviewPr.addEventListener('click', function () {
      var btnReview = document.getElementById('btn-review-pr');
      if (btnReview) btnReview.click();
    });
  }
  // Empty state stays in sync with project changes — the project-switcher
  // module dispatches `klaussy:project-changed` when projects change so we
  // can re-run the no-project check without polling.
  window.addEventListener('klaussy:project-changed', App.updateEmptyState);

})(window.App);
