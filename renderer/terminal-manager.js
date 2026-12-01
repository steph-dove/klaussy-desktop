// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
window.TerminalManager = (function () {
  var escHtml = AppUtils.escHtml;
  var tasks = AppState.tasks;
  var terminalsEl = document.getElementById('terminals');
  var emptyState = document.getElementById('empty-state');
  var btnLayout = document.getElementById('btn-layout');
  var taskList = document.getElementById('task-list');
  var layouts = ['single', 'columns', 'grid'];
  var layoutIcons = {
    single: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5"/></svg>',
    columns: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="13" rx="1"/><rect x="9" y="1.5" width="5.5" height="13" rx="1"/></svg>',
    grid: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/></svg>'
  };

  // Output means busy; an agent quiet this long is at its prompt, waiting on you.
  var QUIET_MS = 2500;
  // Output this soon after a keystroke or a resize is an echo or a redraw, not work.
  var ECHO_MS = 300;
  var STATUS_TEXT = { working: 'working', waiting: 'waiting for you', idle: '' };
  function setPaneStatus(entry, status) {
    if (!entry || entry.paneStatus === status) return;
    entry.paneStatus = status;
    var dot = entry.container.querySelector('.grid-dot');
    if (dot) dot.dataset.status = status;
    var text = entry.container.querySelector('.grid-label-status');
    if (text) text.textContent = STATUS_TEXT[status];
  }
  function noteInput(entry) { if (entry) entry.lastInputAt = Date.now(); }
  function noteOutput(entry) {
    if (!entry || Date.now() - (entry.lastInputAt || 0) < ECHO_MS) return;
    setPaneStatus(entry, 'working');
    clearTimeout(entry.quietTimer);
    entry.quietTimer = setTimeout(function () {
      setPaneStatus(entry, entry.alive && entry.mode && entry.mode !== 'shell' ? 'waiting' : 'idle');
    }, QUIET_MS);
  }
  function noteExit(entry) {
    if (!entry) return;
    clearTimeout(entry.quietTimer);
    setPaneStatus(entry, 'idle');
  }

  // Falls back to the primary when the active sub is dead, since writes to a dead sub are discarded.
  function writeToActive(id, text) {
    var entry = tasks.get(id);
    var activeSubId = entry ? entry.activeSubId : null;
    if (activeSubId != null && entry) {
      var sub = entry.subTerminals.find(function (s) { return s.subId === activeSubId; });
      if (!sub || !sub.alive) activeSubId = null;
    }
    window.klaus.terminal.write(id, text, activeSubId);
  }

  // A browser drop or clipboard image has no path, so its bytes are saved to a temp file first.
  // Resolves to the quoted paths written; `subId` picks the tab (null = primary, omitted = active).
  async function insertFiles(id, files, subId) {
    if (!id || !files || !files.length) return [];
    var results = await Promise.all(files.map(window.AttachmentInput.pathForDropped));
    var failed = results.filter(function (r) { return !r.path; });
    if (failed.length && window.toast) window.toast.error(window.AttachmentInput.describeErrors(failed));
    var paths = results.filter(function (r) { return r.path; }).map(function (r) { return window.AttachmentInput.quotePath(r.path); });
    if (!paths.length || !tasks.has(id)) return [];
    if (subId === undefined) writeToActive(id, paths.join(' ') + ' ');
    else window.klaus.terminal.write(id, paths.join(' ') + ' ', subId);
    return paths;
  }

  var PAPERCLIP = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M13.5 7.5l-5.6 5.6a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3l-6 6a1.2 1.2 0 0 1-1.7-1.7l5.4-5.4"></path></svg>';
  var ADDED_MS = 6000;

  // The bar under a pane: a button to attach files, and the drop target for the whole pane.
  // Pane reordering drags carry no files, so they never light it up.
  function buildAttachBar(container, id, name) {
    var bar = document.createElement('div');
    bar.className = 'pane-attach-bar';
    bar.innerHTML = '<button type="button" class="pane-attach-btn">' + PAPERCLIP + '<span>Attach files</span></button>'
      + '<span class="pane-attach-hint">or drop screenshots here</span>'
      + '<span class="pane-attach-drop" aria-hidden="true">' + PAPERCLIP + '<span>Drop to attach</span></span>'
      + '<span class="pane-attach-added" role="status"></span>'
      + '<input type="file" multiple hidden>';
    var btn = bar.querySelector('.pane-attach-btn');
    var input = bar.querySelector('input');
    var added = bar.querySelector('.pane-attach-added');
    nameForTask(btn, function () { return 'Attach files to ' + name; });
    var addedTimer = null;

    async function attach(files) {
      var paths = await attachToPane(id, files);
      if (!paths.length) return;
      var shown = paths.length === 1 ? paths[0].split(/[\\/]/).pop().replace(/^"|"$/g, '') : paths.length + ' files';
      added.innerHTML = '';
      added.appendChild(document.createElement('span')).textContent = 'Added ' + shown;
      added.appendChild(document.createElement('span')).textContent = '\u00b7 press Enter to send';
      bar.classList.add('has-added');
      clearTimeout(addedTimer);
      addedTimer = setTimeout(function () { bar.classList.remove('has-added'); added.innerHTML = ''; }, ADDED_MS);
    }

    btn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      var files = input.files ? Array.from(input.files) : [];
      input.value = ''; // lets the same file be chosen again
      attach(files);
    });
    container.addEventListener('dragover', function (e) {
      if (!window.AttachmentInput.draggingFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      bar.classList.add('is-dragging');
    });
    container.addEventListener('dragleave', function (e) {
      if (!container.contains(e.relatedTarget)) bar.classList.remove('is-dragging');
    });
    container.addEventListener('drop', function (e) {
      if (!window.AttachmentInput.draggingFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      bar.classList.remove('is-dragging');
      attach(Array.from(e.dataTransfer.files));
    });
    container.appendChild(bar);
  }

  // Leaves the paths in the prompt with the terminal focused, so Enter sends them.
  async function attachToPane(id, files) {
    var paths = await insertFiles(id, files);
    var entry = tasks.get(id);
    if (!paths.length || !entry) return paths;
    var sub = entry.activeSubId != null
      ? entry.subTerminals.find(function (x) { return x.subId === entry.activeSubId && x.alive; }) : null;
    (sub || entry).terminal.focus();
    return paths;
  }

  // Text pastes as text; with none on the clipboard, an image there goes in as a saved file.
  async function pasteClipboard(id, subId) {
    var fail = function (why) { if (window.toast) window.toast.error('Couldn’t paste: ' + why); };
    var clip = navigator.clipboard;
    if (!clip) return fail('this page can’t read the clipboard');
    try {
      var text = '';
      try { text = await clip.readText(); } catch (_) { /* no text, or not allowed: look for an image */ }
      if (text) return window.klaus.terminal.write(id, text, subId);
      if (!clip.read) return;
      var clipItems = await clip.read();
      var found = [];
      for (var i = 0; i < clipItems.length; i++) {
        var type = clipItems[i].types.find(function (t) { return t.indexOf('image/') === 0; });
        if (!type) continue;
        var blob = await clipItems[i].getType(type);
        var ext = (type.split('/')[1] || 'png').replace(/\+.*$/, '').replace(/^x-/, '');
        found.push(new File([blob], 'pasted-image.' + ext, { type: type }));
      }
      if (found.length) await insertFiles(id, found, subId);
    } catch (err) {
      fail((err && err.message) || String(err));
    }
  }

  // Refit an xterm whenever its wrapper's box changes, via ResizeObserver
  // (fires after layout settles, unlike the old setTimeout guess). Skips
  // hidden/zero-size wrappers; returns a disconnect fn for cleanup.
  function observeWrapperFit(wrapperEl, fit) {
    if (typeof ResizeObserver === 'undefined') return function () {};
    var pending = false;
    var ro = new ResizeObserver(function () {
      if (pending) return; // coalesce bursts into one fit per frame
      pending = true;
      requestAnimationFrame(function () {
        pending = false;
        if (!wrapperEl.clientHeight || !wrapperEl.clientWidth || wrapperEl.offsetParent === null) return;
        try { fit(); } catch (e) { /* terminal disposed mid-resize */ }
      });
    });
    ro.observe(wrapperEl);
    return function () { try { ro.disconnect(); } catch (e) {} };
  }

  // ---- addTaskToUI ----

  function addTaskToUI(task) {
    var id = task.id;
    if (tasks.has(id)) { switchToTask(id); return; }
    var name = task.name;
    var worktreePath = task.worktreePath;
    var branch = task.branch;

    var Terminal = window.Terminal;
    var FitAddon = window.FitAddon;
    var termTheme = ThemeManager.getTerminalTheme();

    var terminal = new Terminal({
      cursorBlink: !AppUtils.prefersReducedMotion(),
      fontSize: AppState.currentFontSize,
      fontFamily: AppUtils.terminalFont(AppState.savedPrefs.fontFamily),
      lineHeight: AppState.savedPrefs.lineHeight || 1.45,
      cursorStyle: AppState.savedPrefs.cursorStyle || 'block',
      scrollback: 10000,
      theme: termTheme,
      // Adjust only low-contrast cells so text is never invisible (e.g. white
      // fg in light mode); high-contrast text is untouched.
      minimumContrastRatio: 4.5,
      allowProposedApi: true,
      screenReaderMode: AppUtils.screenReaderMode(AppState.savedPrefs),
    });

    var fitAddon = new FitAddon.FitAddon();
    terminal.loadAddon(fitAddon);
    AppUtils.useUnicode11(terminal);

    var SearchAddon = window.SearchAddon;
    var searchAddon = new SearchAddon.SearchAddon();
    terminal.loadAddon(searchAddon);

    var WebLinksAddon = window.WebLinksAddon;
    var webLinksAddon = new WebLinksAddon.WebLinksAddon(function (_event, uri) {
      window.klaus.gh.openExternal(uri);
    });
    terminal.loadAddon(webLinksAddon);

    var container = document.createElement('div');
    container.className = 'terminal-container';
    container.dataset.id = id;
    if (!branch) container.classList.add('branchless');

    var label = document.createElement('div');
    label.className = 'grid-label';

    // Name span (drag/click) vs actions span (dropdown) are split so the
    // dropdown trigger can't start a drag or switch tasks. Layout: <dot> <repo>
    // › <branch>; branch not dir name (dir would just repeat the repo segment).
    var repoName = task.repoPath ? task.repoPath.split('/').filter(Boolean).pop() : '';
    var branchLabel = branch || (worktreePath ? worktreePath.split('/').filter(Boolean).pop() : name);
    var nameSpan = document.createElement('span');
    nameSpan.className = 'grid-label-name';
    nameSpan.title = worktreePath || '';
    nameSpan.innerHTML = '<span class="grid-dot ' + (task.alive !== false ? 'alive' : 'exited') + '" aria-hidden="true"></span>'
      + (repoName ? '<span class="grid-label-repo">' + escHtml(repoName) + '</span><span class="grid-label-sep">›</span>' : '')
      + '<span class="grid-label-branch">' + escHtml(branchLabel) + '</span>'
      + '<span class="grid-label-status"></span>';

    var actionsSpan = document.createElement('span');
    actionsSpan.className = 'grid-label-actions';

    label.appendChild(nameSpan);
    label.appendChild(actionsSpan);

    // Branchless (Open Folder) tasks get a persistent warning banner inside
    // their own terminal container so it only covers that pane — never the
    // neighboring worktree terminals in grid/columns view.
    if (!branch) {
      var warning = document.createElement('div');
      warning.className = 'terminal-warning';
      warning.innerHTML =
        '<span class="terminal-warning-icon" aria-hidden="true">&#9888;</span>' +
        '<span class="terminal-warning-text">Not in a git worktree — ' +
          '<a href="#" class="terminal-warning-link">Open as worktree</a>' +
          ' to enable diff &amp; PR features.' +
        '</span>';
      warning.querySelector('.terminal-warning-link').addEventListener('click', function (e) {
        e.preventDefault();
        // Reuse the sidebar + button's existing modal — the "New Worktree"
        // and "Existing Worktree" tabs cover both the "promote this folder"
        // and "attach a sibling" cases.
        var btn = document.getElementById('btn-new-task');
        if (btn) btn.click();
      });
      container.appendChild(warning);
    }

    nameSpan.addEventListener('click', function () {
      if (currentLayout() === 'single') {
        switchToTask(id);
      } else {
        AppState.focusedTaskId = id;
        AppState.activeTaskId = id;
        markFocusedContainer(id);
        Events.emit('task:switched', { task: tasks.get(id) || null });
      }
    });

    A11y.makeButton(nameSpan);
    nameSpan.setAttribute('aria-describedby', 'pane-move-hint');
    // Keyboard alternative to drag-reordering (WCAG 2.5.7).
    nameSpan.addEventListener('keydown', function (e) {
      if (!e.altKey || currentLayout() === 'single') return;
      var back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
      if (!back && e.key !== 'ArrowRight' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      var panes = Array.from(terminalsEl.querySelectorAll('.terminal-container'));
      var i = panes.indexOf(container);
      var j = back ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= panes.length) return;
      terminalsEl.insertBefore(container, back ? panes[j] : panes[j].nextSibling);
      nameSpan.focus();
      fitAllTerminals();
      A11y.announce('Moved to position ' + (j + 1) + ' of ' + panes.length);
    });

    // Grid drag-and-drop reordering
    nameSpan.draggable = true;
    nameSpan.addEventListener('dragstart', function (e) {
      if (currentLayout() === 'single') { e.preventDefault(); return; }
      container.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id.toString());
    });
    nameSpan.addEventListener('dragend', function () {
      container.classList.remove('dragging');
      terminalsEl.querySelectorAll('.terminal-container').forEach(function (el) {
        el.classList.remove('drag-over');
      });
    });
    container.addEventListener('dragover', function (e) {
      if (currentLayout() === 'single') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      var dragging = terminalsEl.querySelector('.dragging');
      if (dragging && dragging !== container) {
        container.classList.add('drag-over');
      }
    });
    container.addEventListener('dragleave', function () {
      container.classList.remove('drag-over');
    });
    container.addEventListener('drop', function (e) {
      e.preventDefault();
      container.classList.remove('drag-over');
      var dragging = terminalsEl.querySelector('.dragging');
      if (!dragging || dragging === container) return;
      var rect = container.getBoundingClientRect();
      var isVertical = currentLayout() === 'grid';
      var mid = isVertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
      var pos = isVertical ? e.clientY : e.clientX;
      if (pos < mid) {
        terminalsEl.insertBefore(dragging, container);
      } else {
        terminalsEl.insertBefore(dragging, container.nextSibling);
      }
      fitAllTerminals();
    });

    container.appendChild(label);
    terminalsEl.appendChild(container);

    // Worktree-header actions dropdown. Opens a small menu with Plan/Debug/
    // Review — each dispatches to a helper that spawns a new Claude sub-tab
    // on this task's worktree and kicks off the appropriate command.
    buildActionsDropdown(actionsSpan, id);
    nameForTask(actionsSpan.querySelector('.actions-dropdown-btn'), function () { return 'Actions for ' + task.name; });

    // Open into a dedicated flex body, not the container: FitAddon sizes from
    // parentElement's height, and the container includes the header + tab bar,
    // so fit() would over-count rows and overflow. (Mirrors sub-terminals.)
    var termBody = document.createElement('div');
    termBody.className = 'terminal-body';
    container.appendChild(termBody);
    terminal.open(termBody);
    AppUtils.attachWebgl(terminal);
    AppUtils.labelTerminal(terminal, function () {
      return task.name + ', ' + AppUtils.modeDisplayName(task.mode) + ' terminal';
    });

    // Scroll-to-bottom button
    var scrollBtn = document.createElement('button');
    scrollBtn.className = 'terminal-scroll-bottom';
    scrollBtn.innerHTML = '&#8595;';
    scrollBtn.title = 'Scroll to bottom';
    nameForTask(scrollBtn, function () { return 'Scroll ' + task.name + ' to bottom'; });
    scrollBtn.style.display = 'none';
    container.appendChild(scrollBtn);
    scrollBtn.addEventListener('click', function () {
      terminal.scrollToBottom();
      scrollBtn.style.display = 'none';
    });
    terminal.onScroll(function () {
      var buf = terminal.buffer.active;
      var atBottom = buf.viewportY >= buf.baseY;
      scrollBtn.style.display = atBottom ? 'none' : 'block';
    });

    // Track focus
    terminal.textarea.addEventListener('focus', function () {
      if (AppState.focusedTaskId !== id) {
        AppState.focusedTaskId = id;
        AppState.activeTaskId = id;
        markFocusedContainer(id);
        Events.emit('task:switched', { task: tasks.get(id) || null });
      }
    });

    // Custom key handling
    terminal.attachCustomKeyEventHandler(function (e) {
      if (e.type !== 'keydown') return true;
      if (e.key === 'Enter' && e.shiftKey) {
        // Known limitation: Ink can't reliably tell Shift+Enter from Enter in
        // our PTY. No escape sequence inserts a newline reliably; only the
        // backslash-escape (`\<Enter>`) triggers multi-line, so we send that.
        window.klaus.terminal.write(id, '\\\r');
        return false;
      }
      if (AppUtils.isAppShortcut(e, 'c')) {
        var sel = terminal.getSelection();
        if (sel) { navigator.clipboard.writeText(sel); return false; }
        return true;
      }
      if (AppUtils.isAppShortcut(e, 'v')) {
        // preventDefault is critical: returning false only stops xterm's
        // handler, but the native paste event still fires on the helper
        // textarea and pastes a second time. preventDefault kills that path.
        e.preventDefault();
        pasteClipboard(id, null);
        return false;
      }
      if (AppUtils.isAppShortcut(e, 'f')) { SearchBar.open(id); return false; }
      if (AppUtils.isClearShortcut(e)) { terminal.clear(); return false; }
      if (AppUtils.isAppShortcut(e, 'Equal')) { e.preventDefault(); zoomIn(); return false; }
      if (AppUtils.isAppShortcut(e, 'Minus')) { e.preventDefault(); zoomOut(); return false; }
      if (AppUtils.isAppShortcut(e, 'Digit0')) { e.preventDefault(); zoomReset(); return false; }
      // Returning false keeps xterm from sending app shortcuts to the shell as control codes.
      return !AppUtils.isAnyAppShortcut(e);
    });

    buildAttachBar(container, id, name);

    // Wire up I/O
    var cleanup = [];
    var removeDataListener = window.klaus.terminal.onData(id, function (data) {
      terminal.write(data);
      noteOutput(tasks.get(id));
      if (window.DevLoopPanel && window.DevLoopPanel.feedTerminalData) {
        window.DevLoopPanel.feedTerminalData(id, data);
      }
      if (AppState.activeTaskId !== id) {
        Sidebar.showUnreadBadge(id);
      }
    });
    cleanup.push(removeDataListener);

    var removeExitListener = window.klaus.terminal.onExit(id, function () {
      var t = tasks.get(id);
      if (!t) return;
      t.alive = false;
      noteExit(t);
      Sidebar.updateItem(id);
    });
    cleanup.push(removeExitListener);

    terminal.onData(function (data) {
      noteInput(tasks.get(id));
      window.klaus.terminal.write(id, data);
    });
    terminal.onResize(function () { noteInput(tasks.get(id)); });

    // Right-click context menu
    container.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      e.stopPropagation();
      window._showContextMenu(e.clientX, e.clientY, id);
    }, true);

    var taskEntry = {
      id: id, name: name, worktreePath: worktreePath, branch: branch,
      repoPath: task.repoPath || null,
      mode: task.mode || 'claude',
      devLoop: task.devLoop === true,
      terminal: terminal, fitAddon: fitAddon, searchAddon: searchAddon,
      container: container, cleanup: cleanup,
      alive: task.alive !== false,
      notifyEnabled: true,
      subTerminals: [], activeSubId: null,
    };
    tasks.set(id, taskEntry);
    if (window.BroadcastBar) window.BroadcastBar.update();

    // Auto-fit the primary terminal on body resize, emitting an IPC resize only
    // when the grid changed. Stored on the task (not `cleanup`) so it survives
    // rewireTerminal's reset; disconnected in removeTaskFromUI.
    taskEntry.disconnectResize = observeWrapperFit(termBody, function () {
      var t = taskEntry.terminal;
      var pc = t.cols, pr = t.rows;
      taskEntry.fitAddon.fit();
      if (t.cols !== pc || t.rows !== pr) {
        window.klaus.terminal.resize(id, t.cols, t.rows);
      }
    });

    // Sub-terminal tab bar. Tabs are labeled with the model their agent is on
    // ("Claude Fable 5", "Shell"), via the .sub-tab-label span — a span so
    // the async model stamp can't clobber sibling nodes/listeners.
    var subTabBar = document.createElement('div');
    subTabBar.className = 'sub-terminal-tabs';
    subTabBar.innerHTML =
      '<button class="sub-tab active" aria-current="true" data-sub-id="0"><span class="sub-tab-label">Primary</span></button>' +
      '<span class="sub-tab-add-wrap"><button class="sub-tab-add" title="Add a tab (pick an agent or shell)" aria-label="Add a tab">+</button></span>';
    label.insertBefore(subTabBar, actionsSpan);
    updatePrimaryAgentTab(taskEntry);
    nameForTask(subTabBar.querySelector('.sub-tab-add'), function () { return 'Add a tab to ' + task.name; });

    var quickChips = document.createElement('div');
    quickChips.className = 'terminal-quick-chips';
    quickChips.innerHTML =
      '<button type="button" class="quick-chip quick-chip-featured" data-action="rest-of-the-owl" title="🦉 Full Dev Loop (Rest of the Owl): Plan ➔ Code ➔ Review ➔ QA &amp; Video ➔ Create PR ➔ Pull &amp; Resolve Feedback ➔ Pull &amp; Fix CI ➔ Notify when Green"><span aria-hidden="true">🦉</span> <span class="quick-chip-text">Full Dev Loop</span></button>' +
      '<button type="button" class="quick-chip" data-action="plan" title="Plan and implement a task"><span aria-hidden="true">📋</span> <span class="quick-chip-text">Plan</span></button>' +
      '<button type="button" class="quick-chip" data-action="debug" title="Debug and fix an issue"><span aria-hidden="true">🐞</span> <span class="quick-chip-text">Debug</span></button>' +
      '<button type="button" class="quick-chip" data-action="review" title="Review working diff"><span aria-hidden="true">🔍</span> <span class="quick-chip-text">Review</span></button>';
    quickChips.querySelectorAll('.quick-chip').forEach(function (chip) {
      var visible = chip.textContent.replace(/^\S+\s+/, '');
      nameForTask(chip, function () { return visible + ' on ' + task.name; });
    });
    quickChips.addEventListener('click', function (e) {
      var chip = e.target.closest('.quick-chip');
      if (!chip) return;
      var action = chip.dataset.action;
      if (action && window.ActionModal && window.ActionModal.run) {
        window.ActionModal.run(id, action);
      }
    });
    label.insertBefore(quickChips, actionsSpan);

    // A rebuilt container starts with no dots.
    if (window.DevLoopPanel && window.DevLoopPanel.getState && window.DevLoopPanel.getState(id)) {
      window.DevLoopPanel.renderMiniHud(container, id);
    }

    subTabBar.addEventListener('click', function (e) {
      e.stopPropagation();
      // Only emit when the task actually changed; re-emitting on the active
      // task made subscribers (closeFileViewerOnTaskSwitch, DiffPanel.refresh)
      // needlessly wipe the file viewer / refetch git state.
      var changed = AppState.activeTaskId !== id;
      AppState.focusedTaskId = id;
      AppState.activeTaskId = id;
      if (changed) {
        Events.emit('task:switched', { task: tasks.get(id) || null, refreshDiff: true });
      }
    });

    subTabBar.querySelector('.sub-tab[data-sub-id="0"]').addEventListener('click', function () {
      switchSubTerminal(taskEntry, null);
    });

    // The "+" opens a small picker so the user can start a new tab on this
    // worktree with any AI agent (or a plain shell) — e.g. run the same task
    // in Codex alongside the Claude primary tab.
    var addBtn = subTabBar.querySelector('.sub-tab-add');
    var addWrap = subTabBar.querySelector('.sub-tab-add-wrap');
    var addMenu = document.createElement('div');
    addMenu.className = 'actions-dropdown-menu sub-tab-add-menu';
    addMenu.style.display = 'none';
    var agentItems = ((window.klaus.ui && window.klaus.ui.providers) || []).map(function (p) {
      return '<button class="actions-dropdown-item" data-mode="' + p.id + '">' + escHtml(p.displayName) + '</button>';
    }).join('');
    addMenu.innerHTML = agentItems
      + '<div class="actions-dropdown-divider"></div>'
      + '<button class="actions-dropdown-item" data-mode="shell">Shell</button>';
    addWrap.appendChild(addMenu);
    A11y.dropdownMenu(addBtn, addMenu, '.actions-dropdown-item');
    // Not a tablist: the "+" menu button shares the strip, which a tablist can't contain.
    subTabBar.setAttribute('role', 'toolbar');
    subTabBar.setAttribute('aria-label', 'Terminal tabs');
    A11y.arrowNav(subTabBar, '.sub-tab', { orientation: 'horizontal' });
    subTabBar.addEventListener('keydown', function (e) {
      var close = e.key === 'Delete' && e.target.closest('.sub-tab') && e.target.querySelector('.sub-tab-close');
      if (!close) return;
      e.preventDefault();
      close.dataset.keyboard = '1';
      close.click();
    });

    addBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var isOpen = addMenu.style.display !== 'none';
      if (openMenuEl && openMenuEl !== addMenu) openMenuEl.style.display = 'none';
      addMenu.style.display = isOpen ? 'none' : 'flex';
      openMenuEl = isOpen ? null : addMenu;
    });

    addMenu.addEventListener('click', async function (e) {
      e.stopPropagation();
      var item = e.target.closest('.actions-dropdown-item');
      if (!item) return;
      addMenu.style.display = 'none';
      openMenuEl = null;
      var mode = item.dataset.mode;
      var label = mode === 'shell' ? 'Shell'
        : (window.AppUtils ? AppUtils.modeDisplayName(mode) : mode);
      try {
        var result = await window.klaus.terminal.addSub(id, label, mode);
        if (!result || result.cancelled) return; // user declined the trust prompt
        if (result.error) {
          if (window.toast && window.toast.error) window.toast.error('New tab failed: ' + result.error);
          return;
        }
        addSubTerminalTab(taskEntry, result.subId, result.label, mode, true);
        // Switch to the freshly-created tab so the user immediately sees the
        // agent start (the "+" used to add a hidden tab and never switch).
        switchSubTerminal(taskEntry, result.subId);
      } catch (err) {
        if (window.toast && window.toast.error) window.toast.error('New tab error: ' + (err && err.message || err));
      }
    });

    window.klaus.task.getNotifyEnabled(id).then(function (val) {
      // Returns {idle, ci}; keep notifyEnabled mirroring idle for legacy callers.
      var idle = (val && typeof val === 'object') ? val.idle : val;
      var ci = (val && typeof val === 'object') ? val.ci : true;
      taskEntry.notifyEnabled = idle !== false;
      taskEntry.notifyCIEnabled = ci !== false;
    });

    Sidebar.renderItem(taskEntry);
    emptyState.style.display = 'none';
    // Default to side-by-side once more than one task is open (grid for 3+).
    // switchToTask only marks the active container, so it keeps this layout.
    if (tasks.size >= 3) setLayout('grid');
    else if (tasks.size === 2) setLayout('columns');
    switchToTask(id);
    // Tabs still running in main (a reloaded browser tab, a new window) attach rather than spawn.
    (task.subTerminals || []).forEach(function (s) {
      addSubTerminalTab(taskEntry, s.subId, s.label, s.mode, s.mode !== 'shell');
    });
    // Sub-tabs need this task's tab bar, so they can't be reopened any earlier.
    if (task.subAgentsToReopen && task.subAgentsToReopen.length) {
      reopenSubAgents(id, task.subAgentsToReopen);
    }
  }

  // ---- Agent tab labels (sub-tabs show the model the agent is on) ----

  // "Claude Fable 5", not "claude code 2.1.172". Raw ids come from the
  // pinned Preferences model or the session JSONL (agent-current-model IPC).
  function prettyModelName(raw) {
    if (!raw) return null;
    var s = String(raw).replace(/\[[^\]]*\]\s*$/, '').trim(); // strip "[1m]"-style suffix
    var cap = function (w) { return w.charAt(0).toUpperCase() + w.slice(1); };
    // claude-fable-5 → Claude Fable 5; claude-opus-4-8 → Claude Opus 4.8
    var c = s.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?/i);
    if (c) return 'Claude ' + cap(c[1]) + ' ' + c[2] + (c[3] ? '.' + c[3] : '');
    // Pinned aliases (opus/sonnet/haiku) resolve to the latest of the tier.
    if (/^(opus|sonnet|haiku|fable|mythos)$/i.test(s)) return 'Claude ' + cap(s);
    if (/^gpt-/i.test(s)) return s.replace(/^gpt-/i, 'GPT-');
    var g = s.match(/^gemini-([\d.]+)-([a-z]+)(-preview)?/i);
    if (g) return 'Gemini ' + g[1] + ' ' + cap(g[2]) + (g[3] ? ' (preview)' : '');
    return s;
  }

  // Label a tab: agent name immediately, model once known. The model may not
  // exist at spawn (session file appears with the first response), so callers
  // re-apply on tab switches and recheck periodically to catch /model switches.
  var MODEL_RECHECK_MS = 30 * 1000;
  function applyAgentLabel(span, mode, worktreePath, taskId) {
    if (!span) return;
    var isShell = !mode || mode === 'shell';
    var modeChanged = span.dataset.mode !== (mode || 'shell');
    span.dataset.mode = mode || 'shell';
    if (modeChanged) delete span.dataset.modelTries;
    if (modeChanged || !span.dataset.modelResolved) {
      delete span.dataset.modelResolved;
      span.textContent = isShell ? 'Shell'
        : ((window.AppUtils && AppUtils.modeDisplayName) ? AppUtils.modeDisplayName(mode) : mode);
      span.title = '';
    }
    if (isShell) return;
    span.dataset.modelCheckedAt = String(Date.now());
    window.klaus.task.currentModel(worktreePath, mode, taskId).then(function (res) {
      if (span.dataset.mode !== mode) return; // re-labeled meanwhile (mode change)
      var pretty = prettyModelName(res && res.model);
      if (!pretty) {
        // No model on disk yet — a fresh session has no assistant turn until
        // the first response. Retry with backoff so the label upgrades on its
        // own; tab switches and the 30s recheck also retrigger.
        var tries = Number(span.dataset.modelTries || 0);
        if (tries < 5) {
          span.dataset.modelTries = String(tries + 1);
          setTimeout(function () {
            if (span.isConnected && span.dataset.mode === mode && !span.dataset.modelResolved) {
              applyAgentLabel(span, mode, worktreePath, taskId);
            }
          }, 10000 * (tries + 1));
        }
        return;
      }
      span.textContent = pretty;
      span.title = String(res.model);
      span.dataset.modelResolved = '1';
      delete span.dataset.modelTries;
    }).catch(function (e) {
      console.warn('[agent-current-model]', e);
    });
  }

  // The primary tab tracks the task's own mode (it can change: agent exits to
  // shell, sidebar Resume relaunches an agent). An agent whose CLI has exited
  // keeps its name here so the tab stays the task's identity.
  function updatePrimaryAgentTab(taskEntry) {
    var span = taskEntry.container.querySelector('.sub-tab[data-sub-id="0"] .sub-tab-label');
    var mode = AppUtils.exitedAgent(taskEntry) || taskEntry.mode;
    applyAgentLabel(span, mode, taskEntry.worktreePath, taskEntry.id);
  }

  // Re-resolve tab labels on tab switches: immediately while unresolved (the
  // session file may not have existed yet), then at most every 30s once a
  // model is showing (cheap staleness guard for /model switches).
  function refreshAgentLabels(taskEntry) {
    var due = function (span) {
      if (!span) return false;
      if (!span.dataset.modelResolved) return true;
      return Date.now() - Number(span.dataset.modelCheckedAt || 0) > MODEL_RECHECK_MS;
    };
    var primary = taskEntry.container.querySelector('.sub-tab[data-sub-id="0"] .sub-tab-label');
    // Not applyAgentLabel directly: that would relabel an exited agent "Shell".
    if (due(primary)) updatePrimaryAgentTab(taskEntry);
    taskEntry.subTerminals.forEach(function (s) {
      var span = s.tab && s.tab.querySelector('.sub-tab-label');
      if (span && span.dataset.agentTab && due(span)) {
        applyAgentLabel(span, s.mode, taskEntry.worktreePath, taskEntry.id);
      }
    });
  }

  // Periodic sweep so labels stay truthful without user interaction — e.g. a
  // label resolved early from the CLI-default fallback upgrades to session
  // evidence (or reflects an in-session /model switch) within ~30s.
  setInterval(function () {
    tasks.forEach(function (t) { refreshAgentLabels(t); });
  }, MODEL_RECHECK_MS);

  // ---- Sub-terminal Management ----

  // `agentTab` = opened from the "+" picker, so its label is the agent +
  // version. Purpose-named tabs (Plan/Debug/Review, runInSubTerminal) keep
  // their given label, which runInSubTerminal also reuses by match.
  function addSubTerminalTab(taskEntry, subId, label, mode, agentTab) {
    var id = taskEntry.id;
    var container = taskEntry.container;
    var subTabBar = container.querySelector('.sub-terminal-tabs');
    // Insert before the "+" group. The button lives inside .sub-tab-add-wrap,
    // so reference the wrap (a direct child of the bar) — passing the button
    // itself would throw, since it's not a direct child of subTabBar.
    var addAnchor = subTabBar.querySelector('.sub-tab-add-wrap') || subTabBar.querySelector('.sub-tab-add');

    var tab = document.createElement('button');
    tab.className = 'sub-tab';
    tab.dataset.subId = subId;
    tab.setAttribute('aria-keyshortcuts', 'Delete');
    tab.innerHTML = '<span class="sub-tab-label"></span> <span class="sub-tab-close" aria-hidden="true" title="Close (Delete)">&times;</span>';
    var labelSpan = tab.querySelector('.sub-tab-label');
    if (agentTab) {
      labelSpan.dataset.agentTab = '1';
      applyAgentLabel(labelSpan, mode, taskEntry.worktreePath, taskEntry.id);
    } else {
      labelSpan.textContent = label;
    }
    subTabBar.insertBefore(tab, addAnchor);

    var Terminal = window.Terminal;
    var FitAddon = window.FitAddon;
    var termTheme = ThemeManager.getTerminalTheme();

    var subTerminal = new Terminal({
      cursorBlink: !AppUtils.prefersReducedMotion(),
      fontSize: AppState.currentFontSize,
      fontFamily: AppUtils.terminalFont(AppState.savedPrefs.fontFamily),
      lineHeight: AppState.savedPrefs.lineHeight || 1.45,
      cursorStyle: AppState.savedPrefs.cursorStyle || 'block',
      scrollback: 10000,
      theme: termTheme,
      minimumContrastRatio: 4.5, // never let low-contrast (e.g. white-on-white) text vanish
      allowProposedApi: true,
      screenReaderMode: AppUtils.screenReaderMode(AppState.savedPrefs),
    });

    var subFitAddon = new FitAddon.FitAddon();
    subTerminal.loadAddon(subFitAddon);
    AppUtils.useUnicode11(subTerminal);

    var subWrapper = document.createElement('div');
    subWrapper.className = 'sub-terminal-wrapper';
    subWrapper.dataset.subId = subId;
    subWrapper.style.display = 'none';
    container.appendChild(subWrapper);
    subTerminal.open(subWrapper);
    AppUtils.attachWebgl(subTerminal);
    AppUtils.labelTerminal(subTerminal, function () {
      return taskEntry.name + ', ' + labelSpan.textContent + ' terminal';
    });

    // Same focus tracker as the primary terminal: focusing a sub-terminal in
    // another task switches the active task so the diff/file panels follow
    // that worktree (otherwise grid panels look "stuck").
    subTerminal.textarea.addEventListener('focus', function () {
      if (AppState.focusedTaskId !== id) {
        AppState.focusedTaskId = id;
        AppState.activeTaskId = id;
        markFocusedContainer(id);
        Events.emit('task:switched', { task: tasks.get(id) || null, refreshDiff: true });
      }
    });

    var subCleanup = [];
    var removeData = window.klaus.terminal.onSubData(id, subId, function (data) {
      subTerminal.write(data);
      noteOutput(taskEntry);
    });
    subCleanup.push(removeData);

    var removeExit = window.klaus.terminal.onSubExit(id, subId, function () {
      var sub = taskEntry.subTerminals.find(function (s) { return s.subId === subId; });
      if (sub) sub.alive = false;
    });
    subCleanup.push(removeExit);

    subTerminal.onResize(function () { noteInput(taskEntry); });
    subTerminal.onData(function (data) {
      noteInput(taskEntry);
      window.klaus.terminal.write(id, data, subId);
    });

    subTerminal.attachCustomKeyEventHandler(function (e) {
      if (e.type !== 'keydown') return true;
      if (e.key === 'Enter' && e.shiftKey) {
        // Sub-terminals run a plain shell, not Claude/Ink — a real newline
        // is the correct translation. The main terminal sends the CSI-u
        // encoding because Ink wants it; that doesn't apply here.
        window.klaus.terminal.write(id, '\n', subId);
        return false;
      }
      if (AppUtils.isAppShortcut(e, 'c')) {
        var sel = subTerminal.getSelection();
        if (sel) { navigator.clipboard.writeText(sel); return false; }
        return true;
      }
      if (AppUtils.isAppShortcut(e, 'v')) {
        // See the main-terminal paste handler for why preventDefault is
        // required in addition to returning false.
        e.preventDefault();
        pasteClipboard(id, subId);
        return false;
      }
      if (AppUtils.isClearShortcut(e)) { subTerminal.clear(); return false; }
      return !AppUtils.isAnyAppShortcut(e);
    });

    var subEntry = {
      subId: subId, label: label, mode: mode || 'shell',
      terminal: subTerminal, fitAddon: subFitAddon,
      wrapper: subWrapper, tab: tab, cleanup: subCleanup, alive: true,
    };
    taskEntry.subTerminals.push(subEntry);

    // Same auto-fit for the sub-terminal's wrapper. subCleanup runs on the
    // explicit sub-close path; on full task removal the container (and this
    // wrapper) is detached, so the observer is collected with it.
    subCleanup.push(observeWrapperFit(subWrapper, function () {
      var pc = subTerminal.cols, pr = subTerminal.rows;
      subFitAddon.fit();
      if (subTerminal.cols !== pc || subTerminal.rows !== pr) {
        window.klaus.terminal.resize(id, subTerminal.cols, subTerminal.rows, subId);
      }
    }));

    tab.addEventListener('click', function (e) {
      if (e.target.classList.contains('sub-tab-close')) return;
      switchSubTerminal(taskEntry, subId);
    });

    tab.querySelector('.sub-tab-close').addEventListener('click', async function (e) {
      e.stopPropagation();
      var fromKeyboard = this.dataset.keyboard === '1';
      delete this.dataset.keyboard;
      var neighbor = fromKeyboard && (tab.nextElementSibling && tab.nextElementSibling.matches('.sub-tab')
        ? tab.nextElementSibling : tab.previousElementSibling);
      var killed = await window.klaus.terminal.killSub(id, subId);
      if (killed && killed.reopen && window.App.rememberClosedTask) {
        window.App.rememberClosedTask(Object.assign({ subOf: id, worktreePath: taskEntry.worktreePath }, killed.reopen));
      }
      subCleanup.forEach(function (fn) { fn(); });
      subTerminal.dispose();
      subWrapper.remove();
      tab.remove();
      var idx = taskEntry.subTerminals.indexOf(subEntry);
      if (idx !== -1) taskEntry.subTerminals.splice(idx, 1);
      if (taskEntry.activeSubId === subId) {
        switchSubTerminal(taskEntry, null, !neighbor);
      }
      if (neighbor) neighbor.focus();
    });

    switchSubTerminal(taskEntry, subId);
  }

  function switchSubTerminal(taskEntry, subId, focusTerminal) {
    if (focusTerminal === undefined) focusTerminal = true;
    var container = taskEntry.container;
    taskEntry.activeSubId = subId;
    refreshAgentLabels(taskEntry);

    // The primary xterm now lives inside :scope > .terminal-body (its flex
    // wrapper), so toggle the body, not a direct-child .xterm.
    var primaryBodies = container.querySelectorAll(':scope > .terminal-body');
    primaryBodies.forEach(function (el) {
      el.style.display = subId === null || subId === undefined ? '' : 'none';
    });

    container.querySelectorAll('.sub-terminal-wrapper').forEach(function (w) {
      w.style.display = parseInt(w.dataset.subId, 10) === subId ? '' : 'none';
    });

    container.querySelectorAll('.sub-tab').forEach(function (t) {
      var tabSubId = t.dataset.subId === '0' ? null : parseInt(t.dataset.subId, 10);
      var isActive = (subId === null || subId === undefined) ? t.dataset.subId === '0' : tabSubId === subId;
      t.classList.toggle('active', isActive);
      if (isActive) t.setAttribute('aria-current', 'true');
      else t.removeAttribute('aria-current');
    });

    setTimeout(function () {
      if (subId === null || subId === undefined) {
        taskEntry.fitAddon.fit();
        if (focusTerminal) taskEntry.terminal.focus();
        window.klaus.terminal.resize(taskEntry.id, taskEntry.terminal.cols, taskEntry.terminal.rows);
      } else {
        var sub = taskEntry.subTerminals.find(function (s) { return s.subId === subId; });
        if (sub) {
          sub.fitAddon.fit();
          if (focusTerminal) sub.terminal.focus();
          window.klaus.terminal.resize(taskEntry.id, sub.terminal.cols, sub.terminal.rows, subId);
        }
      }
    }, 50);
  }

  // New plain-shell tab started in `relDir` (relative to the worktree).
  async function openShellAt(taskId, relDir, label) {
    var taskEntry = tasks.get(taskId);
    if (!taskEntry) return { error: 'No active task' };
    var result = await window.klaus.terminal.addSub(taskId, label, 'shell', null, null, relDir);
    if (!result || result.cancelled) return { cancelled: true };
    if (result.error) return { error: result.error };
    addSubTerminalTab(taskEntry, result.subId, result.label, 'shell');
    switchSubTerminal(taskEntry, result.subId);
    return { subId: result.subId };
  }

  // ---- runInSubTerminal (Run buttons) ----

  // Find-or-create a sub-terminal named `label`, clear it, focus it, and type
  // `command` + Enter. Reuse avoids piling up tabs; new shells get a longer
  // boot delay before typing so the login prompt can print first.
  async function runInSubTerminal(taskId, label, command) {
    var taskEntry = tasks.get(taskId);
    if (!taskEntry) return { error: 'No active task' };

    var existing = taskEntry.subTerminals.find(function (s) {
      return s.label === label && s.alive;
    });
    var subEntry;
    var isNew = false;
    if (existing) {
      existing.terminal.clear();
      subEntry = existing;
    } else {
      var result = await window.klaus.terminal.addSub(taskId, label);
      if (result.error) return { error: result.error };
      addSubTerminalTab(taskEntry, result.subId, result.label);
      subEntry = taskEntry.subTerminals[taskEntry.subTerminals.length - 1];
      isNew = true;
    }

    switchSubTerminal(taskEntry, subEntry.subId);

    setTimeout(function () {
      if (!subEntry.alive) return;
      window.klaus.terminal.write(taskId, command + '\r', subEntry.subId);
    }, isNew ? 400 : 50);

    return { ok: true };
  }

  // ---- openClaudeSubTerminal (Actions dropdown) ----

  // Spawn an agent sub-tab on the worktree, seeded with the Plan/Debug/Review
  // prompt passed as the spawn arg (see add-sub-terminal in tasks.js), not
  // typed after boot — which raced TUI startup and mangled multi-line prompts.
  async function openClaudeSubTerminal(taskId, label, command) {
    var taskEntry = tasks.get(taskId);
    if (!taskEntry) return { error: 'No active task' };

    // Use the parent task's agent so a Codex/Antigravity/Copilot task's actions open
    // that same agent; shell-only tasks fall back to the default. (NOTE: the
    // prompt bodies are still Claude-flavored slash commands — see plan-modal.)
    var defaultAgent = (AppState.savedPrefs && (AppState.savedPrefs.defaultProvider || AppState.savedPrefs.defaultMode)) || 'claude';
    var agentMode = (taskEntry.mode && taskEntry.mode !== 'shell') ? taskEntry.mode : defaultAgent;
    var result = await window.klaus.terminal.addSub(taskId, label, agentMode, command);
    if (result.error) return { error: result.error };
    if (result.cancelled) return { cancelled: true };
    addSubTerminalTab(taskEntry, result.subId, result.label, agentMode);
    var subEntry = taskEntry.subTerminals[taskEntry.subTerminals.length - 1];
    switchSubTerminal(taskEntry, subEntry.subId);

    return { ok: true };
  }

  // A session's second agent lived as a tab on this task, not as a task of its
  // own, so bringing the session back recreates it the same way.
  async function reopenSubAgents(taskId, subAgents) {
    var taskEntry = tasks.get(taskId);
    var opened = 0;
    if (!taskEntry || !subAgents || !subAgents.length) return { ok: true, opened: opened };
    for (var i = 0; i < subAgents.length; i++) {
      var agent = subAgents[i];
      if (!agent || !agent.mode) continue;
      var label = agent.label || (window.AppUtils ? AppUtils.modeDisplayName(agent.mode) : agent.mode);
      try {
        var result = await window.klaus.terminal.addSub(taskId, label, agent.mode, null, agent.sessionId || null);
        if (!result || result.error || result.cancelled) continue;
        addSubTerminalTab(taskEntry, result.subId, result.label, agent.mode, true);
        opened++;
      } catch (err) {
        console.warn('[resume] could not reopen', agent.mode, err);
      }
    }
    return { ok: true, opened: opened };
  }

  // ---- buildActionsDropdown (worktree header) ----

  // Open menus are tracked globally so the outside-click handler can close
  // whichever is open when you click anywhere else.
  var openMenuEl = null;
  document.addEventListener('click', function () {
    if (openMenuEl) {
      openMenuEl.style.display = 'none';
      openMenuEl = null;
    }
  });

  // Every pane repeats these controls, so their names carry the task's current name.
  function nameForTask(el, getName) {
    var apply = function () { el.setAttribute('aria-label', getName()); };
    apply();
    el.addEventListener('focus', apply);
  }

  function buildActionsDropdown(host, taskId) {
    var btn = document.createElement('button');
    btn.className = 'actions-dropdown-btn';
    btn.title = 'Actions';
    btn.innerHTML = 'Actions <span class="actions-chevron">&#9662;</span>';

    var menu = document.createElement('div');
    menu.className = 'actions-dropdown-menu';
    menu.style.display = 'none';
    // "Run in <Agent>" spawns a sibling task in THIS worktree with another CLI,
    // so you can run the same work in two agents side by side.
    var providers = (window.klaus.ui && window.klaus.ui.providers) || [];
    var runInItems = providers.map(function (p) {
      return '<button class="actions-dropdown-item" data-run-in="' + p.id + '">Run in ' + escHtml(p.displayName) + '</button>';
    }).join('');
    menu.innerHTML =
      '<button class="actions-dropdown-item actions-featured" data-action="rest-of-the-owl">🦉 Full Dev Loop (Rest of the Owl)...</button>' +
      '<button class="actions-dropdown-item" data-action="grant-permissions">🛡️ Grant Agent Permissions...</button>' +
      '<button class="actions-dropdown-item" data-action="plan">Plan</button>' +
      '<button class="actions-dropdown-item" data-action="debug">Debug</button>' +
      '<button class="actions-dropdown-item" data-action="review">Review</button>' +
      '<div class="actions-dropdown-divider"></div>' +
      runInItems;

    host.appendChild(btn);
    host.appendChild(menu);
    A11y.dropdownMenu(btn, menu, '.actions-dropdown-item');

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var isOpen = menu.style.display !== 'none';
      if (openMenuEl && openMenuEl !== menu) openMenuEl.style.display = 'none';
      // Must be 'flex' (not 'block') — the menu's flex-column layout is how
      // the items stack vertically. Setting 'block' would let buttons flow
      // inline and sit side-by-side.
      menu.style.display = isOpen ? 'none' : 'flex';
      openMenuEl = isOpen ? null : menu;
    });

    menu.addEventListener('click', function (e) {
      e.stopPropagation();
      var target = e.target.closest('.actions-dropdown-item');
      if (!target) return;
      menu.style.display = 'none';
      openMenuEl = null;

      // "Run in <Agent>": spawn a sibling task in the same worktree with the
      // chosen provider, so the user can compare/parallelize agents.
      var runIn = target.dataset.runIn;
      if (runIn) {
        runInAnotherAgent(taskId, runIn);
        return;
      }

      var action = target.dataset.action;
      if (window.ActionModal && typeof window.ActionModal.run === 'function') {
        window.ActionModal.run(taskId, action);
      }
    });
  }

  // Spawn a new task on the same worktree using a different AI CLI. Mirrors the
  // attach-worktree flow the New Task dialog uses for an existing directory.
  async function runInAnotherAgent(taskId, providerId) {
    var src = tasks.get(taskId);
    if (!src || !src.worktreePath) {
      window.toast.error('Cannot determine worktree for this task');
      return;
    }
    // A file-only (branchless) source isn't a git worktree, so attach-worktree
    // would reject it ("not a git repository"). Open it as a plain folder
    // instead so the sibling agent starts in the same directory.
    var result;
    try {
      result = src.branch
        ? await window.klaus.task.attachWorktree(src.worktreePath, providerId, src.repoPath, src.branch)
        : await window.klaus.task.openFolder(src.worktreePath, providerId);
    } catch (err) {
      window.toast.error('Failed to start ' + providerId + ': ' + (err && err.message || err));
      return;
    }
    if (!result || result.cancelled) return; // user declined the trust prompt
    if (result.error) {
      window.toast.error('Failed to start ' + providerId + ': ' + result.error);
      return;
    }
    addTaskToUI(result);
    switchToTask(result.id);
  }

  // ---- rewireTerminal ----

  function rewireTerminal(id) {
    var task = tasks.get(id);
    if (!task) return;
    if (task.cleanup) {
      task.cleanup.forEach(function (fn) { fn(); });
    }
    task.cleanup = [];
    var removeDataListener = window.klaus.terminal.onData(id, function (data) {
      task.terminal.write(data);
      noteOutput(task);
      if (window.DevLoopPanel && window.DevLoopPanel.feedTerminalData) {
        window.DevLoopPanel.feedTerminalData(id, data);
      }
      if (AppState.activeTaskId !== id) {
        Sidebar.showUnreadBadge(id);
      }
    });
    task.cleanup.push(removeDataListener);
    var removeExitListener = window.klaus.terminal.onExit(id, function () {
      var t = tasks.get(id);
      if (!t) return;
      t.alive = false;
      noteExit(t);
      Sidebar.updateItem(id);
    });
    task.cleanup.push(removeExitListener);
  }

  // ---- removeTaskFromUI ----

  function removeTaskFromUI(id) {
    var task = tasks.get(id);
    if (!task) return;
    task.cleanup.forEach(function (fn) { fn(); });
    clearTimeout(task.quietTimer);
    if (task.disconnectResize) task.disconnectResize();
    task.terminal.dispose();
    task.container.remove();
    var item = taskList.querySelector('.task-item[data-id="' + id + '"]');
    if (item) item.remove();
    tasks.delete(id);
    if (AppState.activeTaskId === id) {
      AppState.activeTaskId = null;
      var remaining = Array.from(tasks.keys());
      if (remaining.length > 0) {
        switchToTask(remaining[0]);
      } else {
        document.title = 'Maussian';
        emptyState.style.display = 'flex';
        if (window.BranchlessUI) window.BranchlessUI.apply(null);
        if (window.closeFileViewerOnTaskSwitch) window.closeFileViewerOnTaskSwitch(null);
      }
    }
    if (window.BroadcastBar) window.BroadcastBar.update();
  }

  // ---- switchToTask ----

  var switchSeq = 0;
  var keyedSinceSwitch = false;
  document.addEventListener('keydown', function () { keyedSinceSwitch = true; }, true);

  function switchToTask(id) {
    AppState.activeTaskId = id;
    AppState.focusedTaskId = id;
    AppState.activeSessionName = null;
    Sidebar.hideUnreadBadge(id);
    var switched = tasks.get(id);
    document.title = switched ? 'Maussian \u2014 ' + switched.name : 'Maussian';

    if (window.BroadcastBar) window.BroadcastBar.update();

    taskList.querySelectorAll('.session-group-header').forEach(function (el) {
      el.classList.remove('active');
      var select = el.querySelector('.session-group-select');
      if (select) select.removeAttribute('aria-current');
    });

    taskList.querySelectorAll('.task-item').forEach(function (el) {
      var isActive = Number(el.dataset.id) === id;
      el.classList.toggle('active', isActive);
      var main = el.querySelector('.task-main');
      if (main) {
        if (isActive) main.setAttribute('aria-current', 'true');
        else main.removeAttribute('aria-current');
      }
      if (isActive) {
        var itemsContainer = el.closest('.session-group-items');
        if (itemsContainer && itemsContainer.classList.contains('collapsed')) {
          itemsContainer.classList.remove('collapsed');
          var groupEl = itemsContainer.closest('.session-group');
          var header = groupEl && groupEl.querySelector('.session-group-header');
          if (header) {
            header.classList.remove('collapsed');
            var chevron = header.querySelector('.session-group-chevron');
            if (chevron) chevron.innerHTML = '&#9662;';
            var toggle = header.querySelector('.session-group-toggle');
            if (toggle) toggle.setAttribute('aria-expanded', 'true');
            if (window.Sidebar && window.Sidebar.expandSession) {
              window.Sidebar.expandSession(groupEl.dataset.session);
            }
          }
        }
      }
    });

    terminalsEl.querySelectorAll('.terminal-container').forEach(function (el) {
      el.classList.toggle('active', Number(el.dataset.id) === id);
    });

    var task = tasks.get(id);
    Events.emit('task:switched', { task: task || null });
    if (task) {
      // Terminal focus/resize is the one thing that's intrinsically owned by
      // terminal-manager — not an event subscriber, since only this module
      // knows the xterm instance handle.
      var seq = ++switchSeq;
      var focusAtSwitch = document.activeElement;
      keyedSinceSwitch = false;
      setTimeout(function () {
        // Only the latest switch focuses, and not if a keyboard user moved on (F2, Tab) within the delay.
        var focusMoved = seq !== switchSeq || (keyedSinceSwitch && document.activeElement !== focusAtSwitch);
        if (task.activeSubId !== null && task.activeSubId !== undefined) {
          var sub = task.subTerminals.find(function (s) { return s.subId === task.activeSubId; });
          if (sub) {
            sub.fitAddon.fit();
            if (!focusMoved) sub.terminal.focus();
            window.klaus.terminal.resize(id, sub.terminal.cols, sub.terminal.rows, task.activeSubId);
          }
        } else {
          task.fitAddon.fit();
          task.terminal.scrollToBottom();
          window.klaus.terminal.resize(id, task.terminal.cols, task.terminal.rows);
          if (!focusMoved) task.terminal.focus();
        }
      }, 50);
    }
  }

  // ---- Layout cycling ----

  function currentLayout() {
    return layouts[AppState.layoutIndex];
  }

  // Marks which pane holds input, for the accent ring the multi-pane layouts
  // draw around .active. Single view uses that class for display instead, where
  // switchToTask owns it.
  function markFocusedContainer(id) {
    if (currentLayout() === 'single') return;
    terminalsEl.querySelectorAll('.terminal-container').forEach(function (el) {
      el.classList.toggle('active', Number(el.dataset.id) === id);
    });
  }

  function labelLayoutButton(layout) {
    btnLayout.setAttribute('aria-label', 'Terminal layout: ' + layout + '. Click to cycle');
  }
  labelLayoutButton(currentLayout());

  function applyLayout() {
    var layout = currentLayout();
    terminalsEl.classList.remove('columns-view', 'grid-view');
    btnLayout.classList.toggle('active', layout !== 'single');
    btnLayout.innerHTML = layoutIcons[layout];
    btnLayout.title = 'Layout: ' + layout + ' (click to cycle)';
    labelLayoutButton(layout);

    if (layout === 'single') {
      if (AppState.activeTaskId != null) {
        switchToTask(AppState.activeTaskId);
      }
    } else {
      terminalsEl.classList.add(layout === 'columns' ? 'columns-view' : 'grid-view');
      markFocusedContainer(AppState.focusedTaskId != null ? AppState.focusedTaskId : AppState.activeTaskId);
      fitAllTerminals();
    }
  }

  function cycleLayout() {
    AppState.layoutIndex = (AppState.layoutIndex + 1) % layouts.length;
    applyLayout();
  }

  // Jump straight to a named layout ('single' | 'columns' | 'grid'). Used by
  // multi-repo/worktree creation to open the new terminals side by side —
  // in single layout the extra tasks spawn invisibly and look like failures.
  function setLayout(name) {
    var idx = layouts.indexOf(name);
    if (idx === -1) return;
    AppState.layoutIndex = idx;
    applyLayout();
  }

  function fitAllTerminals() {
    setTimeout(function () {
      tasks.forEach(function (task, id) {
        if (task.activeSubId !== null && task.activeSubId !== undefined) {
          var sub = task.subTerminals.find(function (s) { return s.subId === task.activeSubId; });
          if (sub) {
            sub.fitAddon.fit();
            window.klaus.terminal.resize(id, sub.terminal.cols, sub.terminal.rows, task.activeSubId);
          }
        } else {
          task.fitAddon.fit();
          task.terminal.scrollToBottom();
          window.klaus.terminal.resize(id, task.terminal.cols, task.terminal.rows);
        }
      });
    }, 50);
  }

  btnLayout.addEventListener('click', cycleLayout);

  // ---- Font zoom ----
  var MIN_FONT = 8;
  var MAX_FONT = 28;

  function setFontSize(size) {
    AppState.currentFontSize = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
    tasks.forEach(function (task, id) {
      task.terminal.options.fontSize = AppState.currentFontSize;
      task.fitAddon.fit();
      task.terminal.scrollToBottom();
      window.klaus.terminal.resize(id, task.terminal.cols, task.terminal.rows);
    });
  }

  function zoomIn() { setFontSize(AppState.currentFontSize + 1); }
  function zoomOut() { setFontSize(AppState.currentFontSize - 1); }
  function zoomReset() { setFontSize(13); }

  // ---- Window resize ----
  window.addEventListener('resize', function () {
    if (currentLayout() !== 'single') {
      fitAllTerminals();
    } else if (AppState.activeTaskId != null) {
      var task = tasks.get(AppState.activeTaskId);
      if (task) {
        task.fitAddon.fit();
        window.klaus.terminal.resize(AppState.activeTaskId, task.terminal.cols, task.terminal.rows);
      }
    }
  });

  return {
    addTaskToUI: addTaskToUI,
    removeTaskFromUI: removeTaskFromUI,
    switchToTask: switchToTask,
    rewireTerminal: rewireTerminal,
    cycleLayout: cycleLayout,
    applyLayout: applyLayout,
    setLayout: setLayout,
    currentLayout: currentLayout,
    fitAllTerminals: fitAllTerminals,
    zoomIn: zoomIn,
    zoomOut: zoomOut,
    zoomReset: zoomReset,
    runInSubTerminal: runInSubTerminal,
    openShellAt: openShellAt,
    focusActive: function () {
      var t = tasks.get(AppState.activeTaskId);
      if (!t) return false;
      var sub = (t.activeSubId !== null && t.activeSubId !== undefined)
        ? t.subTerminals.find(function (x) { return x.subId === t.activeSubId; })
        : null;
      var term = (sub || t).terminal;
      term.focus();
      return !!term.element && term.element.contains(document.activeElement);
    },
    openClaudeSubTerminal: openClaudeSubTerminal,
    reopenSubAgents: reopenSubAgents,
    // For callers that change a task's mode after creation (agent → shell
    // conversion, sidebar Resume) so the primary tab's agent label stays
    // truthful.
    refreshAgentChip: function (taskId) {
      var t = tasks.get(taskId);
      if (t) updatePrimaryAgentTab(t);
    },
    // subId list of a task's live split/sub-terminals (excludes the primary
    // pty, which callers address with no subId). Used by broadcast so a single
    // command reaches every terminal in a worktree, not just the primary.
    getLiveSubIds: function (taskId) {
      var t = tasks.get(taskId);
      if (!t || !t.subTerminals) return [];
      return t.subTerminals
        .filter(function (s) { return s.alive !== false; })
        .map(function (s) { return s.subId; });
    },
  };
})();
