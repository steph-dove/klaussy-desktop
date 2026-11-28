// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// PR panel module — view PR details, comments, leave comments, approve/request changes
window.PRPanel = (function () {
  var prInfoEl, commentsListEl, commentInput;
  var currentWorktreePath = null;
  var currentPR = null;
  var currentChecks = null;
  var replyCounter = 0;
  // Stale-while-revalidate cache of `forBranch` results keyed by worktree path,
  // so switching back to a branch shows its PR instantly and the diff-panel
  // Comment action has a PR without a fresh `gh pr view` spawn on every switch.
  var prCache = new Map();

  // Busy buttons stay focusable (aria-disabled + aria-busy); a11y.js swallows their clicks.
  function setBusy(btn, on) {
    if (on) { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-busy', 'true'); }
    else { btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-busy'); }
  }

  function isPrTabActive() {
    var activeTab = document.querySelector('#diff-tabs .diff-tab.active');
    return !!activeTab && activeTab.dataset.tab === 'pr';
  }

  function init() {
    prInfoEl = document.getElementById('pr-info');
    commentsListEl = document.getElementById('pr-comments-list');
    commentInput = document.getElementById('pr-comment-input');

    document.getElementById('btn-pr-comment').addEventListener('click', submitComment);
    document.getElementById('btn-pr-approve').addEventListener('click', function () { submitReview('approve'); });
    document.getElementById('btn-pr-request-changes').addEventListener('click', function () { submitReview('request-changes'); });
    initMergeControls();

    // Event delegation for all comment interactions
    commentsListEl.addEventListener('click', function (e) {
      var askBtn = e.target.closest('.pr-reply-ask-claude');
      if (askBtn) {
        handleAskClaude(askBtn);
        return;
      }
      var sendBtn = e.target.closest('.pr-reply-send');
      if (sendBtn) {
        handleSendReply(sendBtn);
        return;
      }
      var expandBtn = e.target.closest('.pr-hunk-expand-btn');
      if (expandBtn) {
        var wrap = expandBtn.closest('.pr-comment-hunk-wrap');
        if (wrap) wrap.classList.remove('collapsed');
        expandBtn.remove();
        return;
      }
      var resolveBtn = e.target.closest('.pr-thread-resolve-btn');
      if (resolveBtn) {
        handleToggleResolve(resolveBtn);
        return;
      }
      // Toggle a thread when its header is clicked (but ignore other button clicks).
      var header = e.target.closest('.pr-thread-header');
      if (header && (!e.target.closest('button') || e.target.closest('.pr-thread-expand'))) {
        var thread = header.closest('.pr-thread');
        if (thread) {
          thread.classList.toggle(thread.classList.contains('pr-thread-resolved') ? 'pr-thread-expanded' : 'pr-thread-collapsed');
          syncThreadToggle(thread);
        }
        return;
      }
    });

    // Tab switching
    var allTabContents = ['changes-tab-content', 'pr-tab-content', 'files-tab-content', 'search-tab-content', 'history-tab-content', 'plan-tab-content', 'devloop-tab-content', 'notes-tab-content'];
    document.querySelectorAll('#diff-tabs .diff-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        document.querySelectorAll('#diff-tabs .diff-tab').forEach(function (t) { t.classList.remove('active'); });
        tab.classList.add('active');
        var target = tab.dataset.tab;
        allTabContents.forEach(function (id) {
          var el = document.getElementById(id);
          if (el) el.style.display = id === target + '-tab-content' ? '' : 'none';
        });
        if (target === 'pr') {
          loadPR();
        }
        if (target === 'files') {
          window.dispatchEvent(new CustomEvent('load-file-tree'));
        }
        if (target === 'history') {
          window.dispatchEvent(new CustomEvent('load-history'));
        }
        if (target === 'plan') {
          window.dispatchEvent(new CustomEvent('load-plan'));
        }
        if (target === 'devloop') {
          window.dispatchEvent(new CustomEvent('load-devloop'));
        }
        // The notes panel polls while visible, so tell it when it goes away.
        window.dispatchEvent(new CustomEvent(target === 'notes' ? 'load-session-notes' : 'leave-session-notes'));
      });
    });
  }

  function setWorktree(worktreePath) {
    currentWorktreePath = worktreePath;
    currentChecks = null;
    // Serve the PR from cache instantly so a switch back to a branch keeps the
    // Comment action and merge button working with no spawn. Cache miss -> null.
    currentPR = prCache.get(worktreePath) || null;
    prInfoEl.innerHTML = '';
    commentsListEl.innerHTML = '';
    var checksEl = document.getElementById('pr-checks');
    if (checksEl) checksEl.innerHTML = '';
    var aiEl = document.getElementById('pr-ai-review');
    if (aiEl) aiEl.innerHTML = '';
    updateMergeButton();
    // Lazy network: spawn `gh pr view` only when the PR tab is hidden and nothing
    // is cached. When the tab is active, loadPR is the single fetcher.
    if (!currentPR && !isPrTabActive()) fetchPRSilent(worktreePath);
    reloadActiveTab();
  }

  // Subscribe to the renderer event bus for task switches. The public
  // setWorktree stays callable for any code that needs to force a reload.
  Events.on('task:switched', function (detail) {
    var task = detail && detail.task;
    if (!task) return;
    // Match the old gating — PRPanel only updated when DiffPanel was visible
    // (PRPanel renders inside the diff-panel tab strip).
    if (window.DiffPanel && window.DiffPanel.isVisible && !window.DiffPanel.isVisible()) return;
    setWorktree(task.worktreePath);
  });

  async function fetchPRSilent(worktreePathAtRequest) {
    if (!worktreePathAtRequest) return;
    var result;
    try {
      result = await window.klaus.pr.forBranch(worktreePathAtRequest);
    } catch (_) { return; }
    if (result && result.pr) prCache.set(worktreePathAtRequest, result.pr);
    // Drop the response if the user has since switched worktrees or the PR tab
    // has already rendered a fresher result.
    if (worktreePathAtRequest !== currentWorktreePath) return;
    if (currentPR) return;
    if (result && result.pr) {
      currentPR = result.pr;
      updateMergeButton();
    }
  }

  function reloadActiveTab() {
    var activeTab = document.querySelector('#diff-tabs .diff-tab.active');
    if (!activeTab) return;
    var target = activeTab.dataset.tab;
    if (target === 'pr') {
      loadPR();
    } else if (target !== 'changes' && window._reloadDiffTab) {
      window._reloadDiffTab(target, currentWorktreePath);
    }
  }

  async function loadPR() {
    if (!currentWorktreePath) return;
    // Stale-while-revalidate: if we have a cached PR for this worktree, render
    // it immediately so the tab isn't blank during the gh round-trip; otherwise
    // show the loading state. Either way we refetch below and re-render.
    var cachedPr = prCache.get(currentWorktreePath);
    if (cachedPr) {
      currentPR = cachedPr;
      renderPRInfo(cachedPr);
      renderComments(cachedPr);
      updateMergeButton();
    } else {
      prInfoEl.innerHTML = '<div class="pr-loading">Loading PR...</div>';
      commentsListEl.innerHTML = '';
      var checksEl = document.getElementById('pr-checks');
      if (checksEl) checksEl.innerHTML = '';
      var aiEl = document.getElementById('pr-ai-review');
      if (aiEl) aiEl.innerHTML = '';
    }

    var worktreeAtForBranch = currentWorktreePath;
    var result = await window.klaus.pr.forBranch(worktreeAtForBranch);
    // Drop a response that arrived after the user switched worktrees.
    if (worktreeAtForBranch !== currentWorktreePath) return;

    if (result.error) {
      renderPRError(result);
      return;
    }

    if (!result.pr) {
      prCache.delete(worktreeAtForBranch);
      prInfoEl.innerHTML = '<div class="pr-empty">No pull request found for this branch.</div>';
      A11y.announce('No pull request found for this branch');
      return;
    }

    prCache.set(worktreeAtForBranch, result.pr);
    currentPR = result.pr;
    currentChecks = null;
    renderPRInfo(result.pr);
    renderComments(result.pr);
    updateMergeButton();

    // Fetch CI checks and inline review threads in parallel.
    var prNumber = result.pr.number;
    var worktreeAtRequest = currentWorktreePath;
    var [checksResult, threadsResult] = await Promise.all([
      window.klaus.pr.checks(worktreeAtRequest, prNumber),
      window.klaus.pr.reviewThreads(worktreeAtRequest, prNumber),
    ]);

    // Drop stale responses if the user switched worktrees/PRs mid-flight.
    if (worktreeAtRequest !== currentWorktreePath || !currentPR || currentPR.number !== prNumber) return;

    currentChecks = checksResult;
    // Required-checks list is fetched in parallel below; we render once with both.
    var requiredResult = { required: [] };
    try { requiredResult = await window.klaus.pr.requiredChecks(worktreeAtRequest, prNumber); } catch (_) {}
    if (worktreeAtRequest !== currentWorktreePath || !currentPR || currentPR.number !== prNumber) return;
    renderPRChecks(checksResult, requiredResult);
    updateMergeButton();

    if (threadsResult.error) {
      commentsListEl.insertAdjacentHTML('beforeend',
        '<div class="pr-error" style="text-align:left;padding:8px 14px;">Review threads failed: '
        + escHtml(threadsResult.error) + '</div>');
      A11y.announce('Review threads failed: ' + threadsResult.error, 'assertive');
    }
    if (threadsResult.threads && threadsResult.threads.length > 0) {
      renderReviewThreads(threadsResult.threads);
    }

    // Load cached AI review (non-blocking; renders if present)
    loadCachedAiReview(worktreeAtRequest, prNumber);
  }

  // Render a PR-load failure. Access/auth failures get actionable switch/sign-in
  // controls (same gh dialogs as the PR picker); everything else is a plain line.
  function renderPRError(result) {
    var ACCESS = { 'not-found': 1, auth: 1, sso: 1, scope: 1 };
    // Prefer the main process's classification, but fall back to sniffing the
    // message so the switch/sign-in controls still appear if errorKind is
    // missing (e.g. an older main build that returned a flat access string).
    var isAccess = !!ACCESS[result.errorKind]
      || /cannot access this repository|could not resolve|authenticated with the correct|not logged in|bad credentials|http 40[13]|single sign-on|\bsso\b|requires.*scope|missing.*scope/i.test(result.error || result.errorSummary || '');
    A11y.announce('Pull request failed to load: ' + (result.errorSummary || result.error), 'assertive');
    if (!isAccess) {
      prInfoEl.innerHTML = '<div class="pr-error">' + escHtml(result.error) + '</div>';
      return;
    }
    prInfoEl.innerHTML = '<div class="pr-error pr-access-error">'
      + '<div class="pr-access-error-summary">' + escHtml(result.errorSummary || result.error) + '</div>'
      + (result.errorFix ? '<div class="pr-access-error-fix">' + escHtml(result.errorFix) + '</div>' : '')
      + '<div class="pr-access-error-actions">'
        + '<button type="button" class="pr-access-btn pr-access-switch">Switch account</button>'
        + '<button type="button" class="pr-access-btn pr-access-login">Sign in to GitHub</button>'
        + '<button type="button" class="pr-access-btn pr-access-retry">Retry</button>'
      + '</div>'
    + '</div>';
    prInfoEl.querySelector('.pr-access-switch').addEventListener('click', function () {
      window.Dialogs.showGhAccounts({ onChange: function () { loadPR(); } });
    });
    prInfoEl.querySelector('.pr-access-login').addEventListener('click', function () {
      window.Dialogs.showGhLogin({ onSuccess: function () { loadPR(); } });
    });
    prInfoEl.querySelector('.pr-access-retry').addEventListener('click', function () { loadPR(); });
  }

  // Switching account from the top bar (account-switcher.js) retries a PR
  // that failed for access, rather than leaving the error up.
  window.addEventListener('maussian:gh-account-changed', function () {
    if (prInfoEl && prInfoEl.querySelector('.pr-access-error')) loadPR();
  });

  async function loadCachedAiReview(worktreeAtRequest, prNumber) {
    var host = document.getElementById('pr-ai-review');
    if (!host) return;
    var cacheResult = await window.klaus.prReviewCacheGet(worktreeAtRequest, prNumber);
    if (worktreeAtRequest !== currentWorktreePath || !currentPR || currentPR.number !== prNumber) return;
    if (!cacheResult || !cacheResult.cached) return;
    renderCompletedReview(cacheResult.cached.review, cacheResult.cached.savedAt);
  }

  function renderPRChecks(result, requiredResult) {
    var host = document.getElementById('pr-checks');
    if (!host) return;
    host.innerHTML = '';

    if (result.error) {
      host.innerHTML = '<div class="pr-checks-empty">Checks unavailable: ' + escHtml(result.error) + '</div>';
      A11y.announce('Checks unavailable: ' + result.error, 'assertive');
      return;
    }
    var checks = result.checks || [];
    if (checks.length === 0) {
      host.innerHTML = '<div class="pr-checks-empty">No checks reported.</div>';
      return;
    }
    var requiredNames = (requiredResult && requiredResult.required) || [];

    // gh emits normalized buckets: pass, fail, pending, skipping, cancel.
    // Fall back to `state` when a check row has no bucket.
    function bucketOf(c) {
      if (c.bucket) return c.bucket;
      var s = (c.state || '').toLowerCase();
      if (s === 'success' || s === 'neutral') return 'pass';
      if (s === 'failure' || s === 'timed_out' || s === 'action_required' || s === 'error') return 'fail';
      if (s === 'cancelled') return 'cancel';
      if (s === 'skipped') return 'skipping';
      return 'pending';
    }

    var counts = { pass: 0, fail: 0, pending: 0, cancel: 0, skipping: 0 };
    checks.forEach(function (c) {
      var b = bucketOf(c);
      counts[b] = (counts[b] || 0) + 1;
    });

    var summaryBits = [];
    if (counts.pass) summaryBits.push('<span class="pr-check-pill pass">&#10003; ' + counts.pass + ' passing</span>');
    if (counts.fail) summaryBits.push('<span class="pr-check-pill fail">&#10007; ' + counts.fail + ' failing</span>');
    if (counts.pending) summaryBits.push('<span class="pr-check-pill pending">&#9711; ' + counts.pending + ' pending</span>');
    if (counts.cancel) summaryBits.push('<span class="pr-check-pill cancel">&#8854; ' + counts.cancel + ' cancelled</span>');
    if (counts.skipping) summaryBits.push('<span class="pr-check-pill skipping">&#8211; ' + counts.skipping + ' skipped</span>');

    if (requiredNames.length > 0) {
      var passingRequired = 0;
      requiredNames.forEach(function (name) {
        var match = checks.find(function (c) { return (c.name || '') === name; });
        if (match && bucketOf(match) === 'pass') passingRequired += 1;
      });
      var allPass = passingRequired === requiredNames.length;
      summaryBits.push('<span class="pr-check-pill required ' + (allPass ? 'pass' : 'gate') + '">'
        + passingRequired + '/' + requiredNames.length + ' required</span>');
    }

    var hasFail = counts.fail > 0;
    var expanded = hasFail; // auto-expand when anything is failing

    var html = '<div class="pr-checks-section' + (expanded ? ' expanded' : '') + '">';
    html += '<button type="button" class="pr-checks-toggle" aria-expanded="' + expanded + '">';
    html += '<span class="pr-checks-summary">' + summaryBits.join(' <span class="pr-check-dot">&middot;</span> ') + '</span>';
    html += '<span class="pr-checks-caret" aria-hidden="true">&#9662;</span>';
    html += '</button>';
    html += '<div class="pr-checks-list">';
    function formatDur(startedAt, completedAt) {
      if (!startedAt) return '';
      var end = completedAt ? new Date(completedAt) : new Date();
      var ms = end - new Date(startedAt);
      if (!isFinite(ms) || ms < 0) return '';
      if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + 's';
      return Math.round(ms / 60000) + 'm';
    }
    checks.forEach(function (c) {
      var b = bucketOf(c);
      var label = c.workflow ? (c.workflow + ' / ' + (c.name || '')) : (c.name || '(unnamed)');
      var dur = formatDur(c.startedAt, c.completedAt);
      html += '<div class="pr-check-row">';
      html += '<span class="pr-check-bucket pr-check-bucket-' + b + '">' + bucketGlyph(b) + '</span>';
      html += '<span class="pr-check-name">' + escHtml(label) + '</span>';
      if (dur) html += '<span class="pr-check-dur">' + dur + '</span>';
      html += '<span class="pr-check-conclusion">' + escHtml(c.state || '') + '</span>';
      if (c.link) {
        html += '<a href="#" class="pr-check-link" data-url="' + escAttr(c.link) + '" title="Open in browser" aria-label="Open ' + escAttr(label) + ' in browser">&#8599;</a>';
      }
      html += '</div>';
    });
    html += '</div>';
    html += '</div>';

    host.innerHTML = html;

    var section = host.querySelector('.pr-checks-section');
    var toggle = host.querySelector('.pr-checks-toggle');
    if (toggle && section) {
      toggle.addEventListener('click', function () {
        toggle.setAttribute('aria-expanded', String(section.classList.toggle('expanded')));
      });
    }
    host.querySelectorAll('.pr-check-link').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        window.klaus.gh.openExternal(a.dataset.url);
      });
    });
  }

  function bucketGlyph(b) {
    switch (b) {
      case 'pass': return '&#10003;';
      case 'fail': return '&#10007;';
      case 'pending': return '&#9711;';
      case 'cancel': return '&#8854;';
      case 'skipping': return '&#8211;';
      default: return '&bull;';
    }
  }

  function renderPRInfo(pr) {
    var stateClass = 'pr-state-' + pr.state.toLowerCase();
    var reviewBadge = '';
    if (pr.reviewDecision) {
      var rdClass = 'pr-review-' + pr.reviewDecision.toLowerCase().replace(/_/g, '-');
      var rdLabel = pr.reviewDecision.replace(/_/g, ' ');
      reviewBadge = ' <span class="pr-review-badge ' + rdClass + '">' + escHtml(rdLabel) + '</span>';
    }

    var html = '<div class="pr-header">';
    html += '<div class="pr-title">';
    html += '<span class="pr-state-badge ' + stateClass + '">' + escHtml(pr.state) + '</span> ';
    html += '<strong>#' + pr.number + '</strong> ' + escHtml(pr.title);
    html += reviewBadge;
    html += '</div>';
    html += '<div class="pr-meta">';
    html += escHtml(pr.baseRefName) + ' &larr; ' + escHtml(pr.headRefName);
    if (pr.additions !== undefined) {
      html += ' &nbsp; <span class="pr-additions">+' + pr.additions + '</span>';
      html += ' <span class="pr-deletions">-' + pr.deletions + '</span>';
    }
    html += '</div>';
    if (pr.url) {
      var isAzure = pr.forge === 'azure' || (pr.url && /\/_git\/[^/]+\/pullrequest\/\d+/i.test(pr.url));
      var isGitLab = !isAzure && (pr.forge === 'gitlab' || (pr.url && /gitlab/i.test(pr.url)));
      var isBitbucket = !isAzure && (pr.forge === 'bitbucket' || (pr.url && (/bitbucket/i.test(pr.url) || /pull-requests/i.test(pr.url))));
      var forgeLabel = isAzure ? 'Azure DevOps' : isBitbucket ? 'Bitbucket' : isGitLab ? 'GitLab' : 'GitHub';
      var itemLabel = isGitLab ? 'MR' : 'PR';
      html += '<div class="pr-url">';
      html += '<a href="#" class="pr-link" data-url="' + escAttr(pr.url) + '">Open on ' + escHtml(forgeLabel) + '</a>';
      html += ' <button type="button" class="pr-open-review-btn" title="Open this ' + itemLabel + ' in the full PR review window">Open in PR Review</button>';
      html += ' <button type="button" class="pr-ai-review-btn" title="Ask AI for a structured review of the whole ' + itemLabel + '">Review with Claude</button>';
      html += '</div>';
    }
    if (pr.body) {
      html += '<div class="pr-body">' + renderMarkdown(pr.body) + '</div>';
    }
    html += '</div>';

    prInfoEl.innerHTML = html;

    var link = prInfoEl.querySelector('.pr-link');
    if (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        window.klaus.gh.openExternal(link.dataset.url);
      });
    }
    var aiBtn = prInfoEl.querySelector('.pr-ai-review-btn');
    if (aiBtn) {
      aiBtn.addEventListener('click', runAiReview);
    }
    var openReviewBtn = prInfoEl.querySelector('.pr-open-review-btn');
    if (openReviewBtn) {
      openReviewBtn.addEventListener('click', async function () {
        setBusy(openReviewBtn, true);
        var orig = openReviewBtn.textContent;
        openReviewBtn.textContent = 'Opening…';
        // URL form needs no active project — gh derives the repo from the URL.
        // The full review surface mounts via the pr-review-state broadcast that
        // pr.load triggers; no extra wiring needed here.
        var res = await window.klaus.pr.load({ number: pr.number, url: pr.url });
        if (res && res.error) {
          window.toast.error('Couldn\'t open PR review:\n' + (res.errorSummary || res.error));
          setBusy(openReviewBtn, false);
          openReviewBtn.textContent = orig;
        }
      });
    }
  }

  // Build the reply area HTML that goes under every comment
  function buildReplyArea(opts) {
    // opts: { id, commentId, author, body, filePath, diffHunk, threadable }
    var rid = 'reply-' + (replyCounter++);
    var html = '<div class="pr-reply-area" id="' + rid + '">';
    // AI analysis area (hidden until Ask Claude is clicked)
    html += '<div class="pr-reply-ai-result" id="' + rid + '-ai" style="display:none;"></div>';
    // Reply input row
    html += '<div class="pr-reply-input-row">';
    var to = escAttr(opts.author || 'comment');
    html += '<textarea class="pr-reply-input" aria-label="Reply to ' + to + '" id="' + rid + '-input" placeholder="Write a reply..." rows="1"></textarea>';
    html += '<button class="pr-reply-ask-claude" data-rid="' + rid + '"';
    html += ' data-author="' + escAttr(opts.author) + '"';
    html += ' data-body="' + escAttr(opts.body) + '"';
    if (opts.filePath) html += ' data-file="' + escAttr(opts.filePath) + '"';
    if (opts.diffHunk) html += ' data-hunk="' + escAttr(opts.diffHunk) + '"';
    html += ' title="Ask Claude to draft a reply" aria-label="Ask Claude to draft a reply to ' + to + '">Claude</button>';
    html += '<button class="pr-reply-send" data-rid="' + rid + '"';
    if (opts.commentId) html += ' data-comment-id="' + escAttr(String(opts.commentId)) + '"';
    html += ' data-threadable="' + (opts.threadable ? '1' : '0') + '"';
    html += ' title="' + (opts.threadable ? 'Reply in thread' : 'Post comment') + '" aria-label="Send reply to ' + to + '">Reply</button>';
    html += '</div>';
    html += '</div>';
    return html;
  }

  function renderComments(pr) {
    var items = [];

    if (pr.comments) {
      pr.comments.forEach(function (c) {
        items.push({
          type: 'comment',
          author: c.author ? c.author.login : 'unknown',
          body: c.body,
          createdAt: c.createdAt,
          commentId: null, // issue comments don't support threading
          threadable: false,
        });
      });
    }

    if (pr.reviews) {
      pr.reviews.forEach(function (r) {
        if (r.state === 'COMMENTED' && !r.body) return;
        items.push({
          type: 'review',
          author: r.author ? r.author.login : 'unknown',
          body: r.body || '',
          state: r.state,
          createdAt: r.submittedAt || r.createdAt,
          commentId: null,
          threadable: false,
        });
      });
    }

    items.sort(function (a, b) {
      return new Date(a.createdAt) - new Date(b.createdAt);
    });

    if (items.length === 0) {
      commentsListEl.innerHTML = '<div class="pr-empty">No comments yet.</div>';
      return;
    }

    var html = '<div class="pr-comments-section">';
    html += '<div class="pr-comments-header">Comments (' + items.length + ')</div>';
    items.forEach(function (item) {
      html += renderCommentItem(item);
    });
    html += '</div>';
    commentsListEl.innerHTML = html;
  }

  function renderCommentItem(item) {
    var time = formatTime(item.createdAt);
    var badge = '';
    if (item.type === 'review' && item.state) {
      var badgeClass = 'pr-review-' + item.state.toLowerCase().replace(/_/g, '-');
      badge = ' <span class="pr-review-badge ' + badgeClass + '">' + escHtml(item.state.replace(/_/g, ' ')) + '</span>';
    }

    var html = '<div class="pr-comment-item">';
    html += '<div class="pr-comment-meta">';
    html += '<strong>' + escHtml(item.author) + '</strong>';
    html += badge;
    html += ' <span class="pr-comment-time">' + escHtml(time) + '</span>';
    html += '</div>';
    if (item.body) {
      html += '<div class="pr-comment-body">' + renderMarkdown(item.body) + '</div>';
    }
    // Reply area under each comment
    if (item.body) {
      html += buildReplyArea({
        commentId: item.commentId || null,
        author: item.author,
        body: item.body,
        threadable: item.threadable,
      });
    }
    html += '</div>';
    return html;
  }

  function renderReviewThreads(threads) {
    if (!threads || threads.length === 0) return;

    // Drop any truly empty threads (should be rare) and warn for debugging.
    var rendered = threads.filter(function (t) {
      var hasComments = t.comments && t.comments.nodes && t.comments.nodes.length > 0;
      if (!hasComments) console.warn('[pr-panel] dropping empty thread', t);
      return hasComments;
    });
    if (rendered.length < threads.length) {
      console.warn('[pr-panel] ' + (threads.length - rendered.length) + ' thread(s) had no comments and were skipped');
    }

    // Count unresolved threads for the header summary
    var unresolved = rendered.filter(function (t) { return !t.isResolved; }).length;
    var summary = rendered.length + ' thread' + (rendered.length === 1 ? '' : 's');
    if (unresolved !== rendered.length) {
      summary += ' (' + unresolved + ' unresolved)';
    }

    var html = '<div class="pr-comments-section">';
    html += '<div class="pr-comments-header">Inline Review Comments — ' + summary + '</div>';

    rendered.forEach(function (t) {
      var comments = t.comments.nodes;

      var root = comments[0];
      var rootDbId = root.databaseId || '';
      var rootAuthor = (root.author && root.author.login) || 'unknown';

      var side = t.diffSide || root.side || 'RIGHT';
      var line = side === 'LEFT' ? (t.originalLine || root.originalLine) : (t.line || root.line);
      var pathLabel = t.path ? (t.path + (line != null ? ':' + line : '')) : '';

      var threadCls = 'pr-thread' + (t.isResolved ? ' pr-thread-resolved' : '')
                                  + (t.isOutdated ? ' pr-thread-outdated' : '');
      html += '<div class="' + threadCls + '" data-thread-id="' + escAttr(t.id) + '">';

      // Thread header: path:line + state badges + resolve toggle
      html += '<div class="pr-thread-header">';
      html += '<button type="button" class="pr-thread-path pr-thread-expand" aria-expanded="' + !t.isResolved + '">' + escHtml(pathLabel || 'Thread') + '</button>';
      html += '<span class="pr-thread-meta">';
      if (t.isOutdated) html += '<span class="pr-thread-badge outdated">outdated</span>';
      if (t.isResolved) {
        html += '<span class="pr-thread-badge resolved">resolved</span>';
        html += '<span class="pr-thread-count">' + comments.length + ' comment' + (comments.length === 1 ? '' : 's') + '</span>';
      }
      var resolveVerb = t.isResolved ? 'Unresolve' : 'Resolve';
      html += '<button type="button" class="pr-thread-resolve-btn" data-thread-id="' + escAttr(t.id) + '" data-resolved="' + (t.isResolved ? '1' : '0') + '"'
           +  (pathLabel ? ' aria-label="' + resolveVerb + ' thread on ' + escAttr(pathLabel) + '"' : '') + '>'
           +  resolveVerb + '</button>';
      html += '</div>';
      html += '</div>';

      // Collapsible body: hunk + conversation + reply box
      html += '<div class="pr-thread-body">';
      // Hunk once at top, using root comment's diffHunk + thread's line/side
      var hunkHtml = renderReviewHunk({
        diff_hunk: root.diffHunk,
        line: t.line,
        original_line: t.originalLine,
        side: side,
      });
      if (!hunkHtml && pathLabel) {
        hunkHtml = '<div class="pr-thread-no-hunk">' + escHtml(pathLabel) + '</div>';
      }
      html += hunkHtml;

      // Conversation
      comments.forEach(function (c, idx) {
        var author = (c.author && c.author.login) || 'unknown';
        var time = formatTime(c.createdAt);
        var isReply = idx > 0;
        var cCls = 'pr-comment-item pr-inline-comment' + (isReply ? ' pr-inline-reply' : '');
        html += '<div class="' + cCls + '">';
        html += '<div class="pr-comment-meta">';
        html += '<strong>' + escHtml(author) + '</strong>';
        html += ' <span class="pr-comment-time">' + escHtml(time) + '</span>';
        html += '</div>';
        html += '<div class="pr-comment-body">' + renderMarkdown(c.body) + '</div>';
        html += '</div>';
      });

      // Single reply composer per thread, anchored to the root comment
      html += buildReplyArea({
        commentId: rootDbId,
        author: rootAuthor,
        body: root.body,
        filePath: t.path || null,
        diffHunk: root.diffHunk || null,
        threadable: true,
      });

      html += '</div>'; // .pr-thread-body
      html += '</div>'; // .pr-thread
    });

    html += '</div>';
    commentsListEl.insertAdjacentHTML('beforeend', html);
  }

  // ---- Ask Claude handler ----

  async function handleAskClaude(btn) {
    var rid = btn.dataset.rid;
    var aiEl = document.getElementById(rid + '-ai');
    var inputEl = document.getElementById(rid + '-input');
    if (!aiEl || !inputEl || !currentPR || !currentWorktreePath) return;

    setBusy(btn, true);
    btn.textContent = 'Thinking…';
    aiEl.style.display = '';
    aiEl.innerHTML = '<div class="pr-ai-loading">Claude is reviewing this comment...</div>';

    var result = await window.klaus.pr.aiReviewComment({
      worktreePath: currentWorktreePath,
      prTitle: currentPR.title,
      prBody: currentPR.body || '',
      commentAuthor: btn.dataset.author,
      commentBody: btn.dataset.body,
      filePath: btn.dataset.file || null,
      diffHunk: btn.dataset.hunk || null,
    });

    setBusy(btn, false);
    btn.textContent = 'Claude';

    if (result.error) {
      aiEl.innerHTML = '<div class="pr-ai-error" role="alert">Failed: ' + escHtml(result.error) + '</div>';
      return;
    }
    A11y.announce('Claude\'s analysis is ready');

    var reviewText = result.review;
    var replyMatch = reviewText.match(/SUGGESTED REPLY:\s*\n?([\s\S]*)/i);
    var suggestedReply = replyMatch ? replyMatch[1].trim() : '';

    var html = '<div class="pr-ai-review-content">';
    html += '<div class="pr-ai-review-header">Claude\'s Analysis</div>';
    html += '<div class="pr-ai-review-body">' + renderMarkdown(reviewText) + '</div>';
    html += '</div>';
    aiEl.innerHTML = html;

    // Fill the textarea with the suggested reply
    if (suggestedReply) {
      inputEl.value = suggestedReply;
      autoGrow(inputEl);
      inputEl.focus();
    }
  }

  // ---- Send reply handler ----

  async function handleSendReply(btn) {
    var rid = btn.dataset.rid;
    var inputEl = document.getElementById(rid + '-input');
    var replyArea = document.getElementById(rid);
    if (!inputEl || !currentPR || !currentWorktreePath) return;

    var body = inputEl.value.trim();
    if (!body) { A11y.fieldError(inputEl, 'Write a reply before posting.'); return; }

    var commentId = btn.dataset.commentId;
    var threadable = btn.dataset.threadable === '1';

    setBusy(btn, true);
    btn.textContent = 'Posting…';

    var result;
    if (threadable && commentId) {
      // Post as a threaded reply to the inline review comment
      result = await window.klaus.pr.replyToComment(currentWorktreePath, currentPR.number, commentId, body);
    } else {
      // Post as a general PR comment
      result = await window.klaus.pr.addComment(currentWorktreePath, currentPR.number, body);
    }

    if (result.error) {
      setBusy(btn, false);
      btn.textContent = 'Reply';
      window.toast.error('Failed to post reply: ' + (result.error || 'Unknown error'));
      return;
    }

    // Show the posted reply inline immediately
    var postedHtml = '<div class="pr-reply-posted">';
    postedHtml += '<div class="pr-comment-meta"><strong>You</strong> <span class="pr-comment-time">just now</span></div>';
    postedHtml += '<div class="pr-comment-body">' + renderMarkdown(body) + '</div>';
    postedHtml += '</div>';

    // Insert before the reply area and reset
    replyArea.insertAdjacentHTML('beforebegin', postedHtml);
    inputEl.value = '';
    autoGrow(inputEl);
    setBusy(btn, false);
    btn.textContent = 'Reply';
    A11y.announce('Reply posted');

    // Hide AI result if showing
    var aiEl = document.getElementById(rid + '-ai');
    if (aiEl) {
      aiEl.style.display = 'none';
      aiEl.innerHTML = '';
    }
  }

  // ---- Resolve / unresolve review thread ----

  async function handleToggleResolve(btn) {
    if (!currentWorktreePath) return;
    var threadId = btn.dataset.threadId;
    var wasResolved = btn.dataset.resolved === '1';
    if (!threadId) return;

    var origText = btn.textContent;
    setBusy(btn, true);
    btn.textContent = wasResolved ? 'Unresolving…' : 'Resolving…';

    var fn = wasResolved ? window.klaus.pr.unresolveThread : window.klaus.pr.resolveThread;
    var result = await fn(currentWorktreePath, threadId);

    if (result && result.error) {
      setBusy(btn, false);
      btn.textContent = origText;
      window.toast.error('Failed to ' + (wasResolved ? 'unresolve' : 'resolve') + ' thread: ' + result.error);
      return;
    }

    // Reflect state locally without a full PR reload
    var thread = btn.closest('.pr-thread');
    if (thread) {
      thread.classList.toggle('pr-thread-resolved', !wasResolved);
      thread.classList.remove('pr-thread-expanded', 'pr-thread-collapsed');
      syncThreadToggle(thread);
    }
    setBusy(btn, false);
    btn.dataset.resolved = wasResolved ? '0' : '1';
    btn.textContent = wasResolved ? 'Resolve' : 'Unresolve';
    var label = btn.getAttribute('aria-label');
    if (label) btn.setAttribute('aria-label', label.replace(/^\w+/, btn.textContent));
    A11y.announce(wasResolved ? 'Thread unresolved' : 'Thread resolved');
  }

  function syncThreadToggle(thread) {
    var toggle = thread.querySelector('.pr-thread-expand');
    if (!toggle) return;
    var expanded = thread.classList.contains('pr-thread-resolved')
      ? thread.classList.contains('pr-thread-expanded')
      : !thread.classList.contains('pr-thread-collapsed');
    toggle.setAttribute('aria-expanded', String(expanded));
  }

  // ---- Whole-PR AI review (F6) ----

  var currentAiReviewId = null;

  async function runAiReview() {
    if (!currentPR || !currentWorktreePath) return;
    var host = document.getElementById('pr-ai-review');
    if (!host) return;
    var btn = prInfoEl.querySelector('.pr-ai-review-btn');

    var requestId = 'ai-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    currentAiReviewId = requestId;

    host.innerHTML = '<div class="pr-ai-review-card">'
      + '<div class="pr-ai-review-header">'
        + '<strong>Claude\'s PR Review</strong>'
        + '<span class="pr-ai-elapsed">0s</span>'
        + '<button type="button" class="pr-ai-cancel-btn" title="Cancel review">Cancel</button>'
        + '<button type="button" class="pr-ai-review-close" title="Dismiss" aria-label="Dismiss">&times;</button>'
      + '</div>'
      + '<div class="pr-ai-progress"></div>'
      + '<div class="pr-ai-review-body">'
        + '<div class="pr-ai-loading">Starting review — small PRs take ~1 min, large PRs (≥150 lines) fan out to 4 parallel agents…</div>'
      + '</div>'
      + '</div>';

    var bodyEl = host.querySelector('.pr-ai-review-body');
    var progressEl = host.querySelector('.pr-ai-progress');
    var elapsedEl = host.querySelector('.pr-ai-elapsed');
    var cancelBtn = host.querySelector('.pr-ai-cancel-btn');
    var closeBtn = host.querySelector('.pr-ai-review-close');

    var startedAt = Date.now();
    var elapsedTimer = setInterval(function () {
      var secs = Math.floor((Date.now() - startedAt) / 1000);
      var mins = Math.floor(secs / 60);
      elapsedEl.textContent = mins > 0 ? mins + 'm ' + (secs % 60) + 's' : secs + 's';
    }, 1000);

    closeBtn.addEventListener('click', function () {
      window.klaus.pr.aiReviewCancel(requestId);
      clearInterval(elapsedTimer);
      host.innerHTML = '';
    });

    cancelBtn.addEventListener('click', function () {
      window.klaus.pr.aiReviewCancel(requestId);
    });

    if (btn) { setBusy(btn, true); btn.textContent = 'Reviewing…'; }

    // Stream handler: parse stream-json events and accumulate the final
    // assistant text; show tool-use calls as progress chips.
    var finalText = '';
    var buffered = '';
    var progressEvents = [];

    function handleEvent(ev) {
      if (!ev || !ev.type) return;
      if (ev.type === 'assistant' && ev.message && ev.message.content) {
        ev.message.content.forEach(function (block) {
          if (block.type === 'text' && block.text) {
            finalText = block.text; // final assistant text block — keep latest
          } else if (block.type === 'tool_use' && block.name) {
            progressEvents.push({ kind: 'tool', name: block.name, input: block.input });
          }
        });
      } else if (ev.type === 'result' && ev.result) {
        finalText = ev.result;
      } else if (ev.type === 'system' && ev.subtype) {
        progressEvents.push({ kind: 'system', text: ev.subtype });
      }
      renderProgress();
      renderFinal();
    }

    function renderProgress() {
      var recent = progressEvents.slice(-6).map(function (p) {
        if (p.kind === 'tool') {
          var hint = '';
          if (p.input) {
            if (p.input.command) hint = String(p.input.command).slice(0, 50);
            else if (p.input.file_path) hint = String(p.input.file_path).split('/').pop();
            else if (p.input.pattern) hint = String(p.input.pattern).slice(0, 30);
            else if (p.input.description) hint = String(p.input.description).slice(0, 40);
          }
          var label = p.name + (hint ? ': ' + hint : '');
          return '<span class="pr-ai-progress-chip">' + escHtml(label) + '</span>';
        }
        return '<span class="pr-ai-progress-chip pr-ai-progress-system">' + escHtml(p.text) + '</span>';
      }).join('');
      progressEl.innerHTML = recent;
    }

    function renderFinal() {
      if (!finalText) return;
      A11y.preserveFocus(bodyEl, function () {
        bodyEl.innerHTML = renderReviewContent(finalText);
        wireFixButtons(bodyEl, finalText);
      });
    }

    var unsubscribe = window.klaus.pr.onAiReviewData(requestId, function (chunk) {
      buffered += chunk;
      var idx;
      while ((idx = buffered.indexOf('\n')) !== -1) {
        var line = buffered.slice(0, idx);
        buffered = buffered.slice(idx + 1);
        if (!line.trim()) continue;
        try { handleEvent(JSON.parse(line)); } catch (e) { /* ignore parse errors */ }
      }
    });

    window.klaus.pr.onAiReviewDone(requestId, function (result) {
      clearInterval(elapsedTimer);
      unsubscribe();
      if (btn) { setBusy(btn, false); btn.textContent = 'Review with Claude'; }
      if (currentAiReviewId !== requestId) return; // stale
      if (cancelBtn) {
        var cancelHadFocus = cancelBtn === document.activeElement;
        cancelBtn.remove();
        if (cancelHadFocus && btn) btn.focus();
      }
      if (result && result.cancelled) {
        bodyEl.innerHTML = '<div class="pr-ai-error">Cancelled.</div>';
        A11y.announce('Review cancelled');
        return;
      }
      if (result && result.error) {
        bodyEl.innerHTML = '<div class="pr-ai-error" role="alert">Failed: ' + escHtml(result.error) + '</div>';
        return;
      }
      // Render final text (if we didn't already via stream events)
      renderFinal();
      A11y.announce('Claude\'s PR review finished');
      progressEl.innerHTML = ''; // clear progress chips once done

      // Persist so reopening the app doesn't lose the review
      if (finalText && currentPR) {
        window.klaus.prReviewCacheSave(currentWorktreePath, currentPR.number, finalText);
      }
    });

    var startResult = await window.klaus.pr.aiReviewStart({
      worktreePath: currentWorktreePath,
      baseBranch: currentPR.baseRefName || 'main',
      requestId: requestId,
    });

    if (startResult && startResult.error) {
      clearInterval(elapsedTimer);
      unsubscribe();
      bodyEl.innerHTML = '<div class="pr-ai-error" role="alert">Failed to start: ' + escHtml(startResult.error) + '</div>';
      if (btn) { setBusy(btn, false); btn.textContent = 'Review with Claude'; }
    }
  }

  // ---- Bottom form: general comment / approve / request changes ----

  async function submitComment() {
    if (!currentPR || !currentWorktreePath) return;
    var body = commentInput.value.trim();
    if (!body) { A11y.fieldError(commentInput, 'Write a comment before posting.'); return; }

    var btn = document.getElementById('btn-pr-comment');
    setBusy(btn, true);
    btn.textContent = 'Posting…';

    var result = await window.klaus.pr.addComment(currentWorktreePath, currentPR.number, body);

    setBusy(btn, false);
    btn.textContent = 'Comment';

    if (result.error) {
      window.toast.error('Failed to post comment: ' + result.error);
      return;
    }

    commentInput.value = '';
    A11y.announce('Comment posted');
    await loadPR();
  }

  async function submitReview(event) {
    if (!currentPR || !currentWorktreePath) return;
    var body = commentInput.value.trim();

    var btnId = event === 'approve' ? 'btn-pr-approve' : 'btn-pr-request-changes';
    var btn = document.getElementById(btnId);
    var origText = btn.textContent;
    setBusy(btn, true);
    btn.textContent = 'Submitting…';

    var result = await window.klaus.pr.review(currentWorktreePath, currentPR.number, event, body || undefined);

    setBusy(btn, false);
    btn.textContent = origText;

    if (result.error) {
      window.toast.error('Review failed: ' + result.error);
      return;
    }

    commentInput.value = '';
    A11y.announce(event === 'approve' ? 'PR approved' : 'Changes requested');
    await loadPR();
  }

  // ---- Utilities ----

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = Math.max(el.scrollHeight, 28) + 'px';
  }

  // Auto-grow all reply textareas on input
  document.addEventListener('input', function (e) {
    if (e.target.classList.contains('pr-reply-input')) {
      autoGrow(e.target);
    }
  });

  function formatTime(isoString) {
    if (!isoString) return '';
    try {
      var d = new Date(isoString);
      var now = new Date();
      var diffMs = now - d;
      var diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return 'just now';
      if (diffMins < 60) return diffMins + 'm ago';
      var diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return diffHours + 'h ago';
      var diffDays = Math.floor(diffHours / 24);
      if (diffDays < 30) return diffDays + 'd ago';
      return d.toLocaleDateString();
    } catch (e) {
      return isoString;
    }
  }

  function renderMarkdown(text) {
    // Extract fenced code blocks BEFORE escaping so their contents aren't
    // double-escaped. The previous impl ran escHtml first, which mangled any
    // `<` inside a code fence by the time triple-backtick replacement ran.
    var src = (text || '').toString();
    var blocks = [];
    src = src.replace(/```(\w*)\n?([\s\S]*?)```/g, function (_match, _lang, code) {
      var idx = blocks.length;
      blocks.push('<pre class="pr-code-block">' + escHtml(code.replace(/\n$/, '')) + '</pre>');
      return '\u0000CODEBLOCK' + idx + '\u0000';
    });
    src = escHtml(src)
      .replace(/`([^`]+)`/g, '<code class="pr-inline-code">$1</code>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>')
      .replace(/\n/g, '<br>');
    src = src.replace(/\u0000CODEBLOCK(\d+)\u0000/g, function (_, i) { return blocks[parseInt(i, 10)]; });
    return src;
  }

  function renderDiffHunk(hunkText) {
    var lines = escHtml(hunkText).split('\n');
    return lines.map(function (line) {
      if (line.startsWith('+')) {
        return '<span class="pr-hunk-add">' + line + '</span>';
      } else if (line.startsWith('-')) {
        return '<span class="pr-hunk-del">' + line + '</span>';
      }
      return '<span>' + line + '</span>';
    }).join('\n');
  }

  // Full inline-comment hunk with line numbers + target line highlight.
  function renderReviewHunk(c) {
    if (!c.diff_hunk) return '';
    var raw = c.diff_hunk.replace(/\n+$/, '');
    if (!raw) return '';
    var lines = raw.split('\n');

    // Locate the (last) @@ header and seed starting line numbers.
    var headerIdx = -1;
    for (var i = 0; i < lines.length; i++) {
      if (/^@@.*@@/.test(lines[i])) headerIdx = i;
    }
    var oldLn = 0, newLn = 0;
    if (headerIdx >= 0) {
      var m = lines[headerIdx].match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) { oldLn = parseInt(m[1], 10) - 1; newLn = parseInt(m[2], 10) - 1; }
    }

    var side = c.side || 'RIGHT';
    var targetLine = side === 'LEFT' ? (c.original_line || c.original_position) : (c.line || c.position);

    var rows = lines.map(function (line, idx) {
      var cls = 'pr-hunk-line';
      var oldN = '', newN = '', isTarget = false;
      if (idx === headerIdx) {
        cls += ' pr-hunk-header-line';
      } else {
        var first = line.charAt(0);
        if (first === '+') {
          newLn++; newN = newLn; cls += ' pr-hunk-add';
          if (side === 'RIGHT' && newLn === targetLine) isTarget = true;
        } else if (first === '-') {
          oldLn++; oldN = oldLn; cls += ' pr-hunk-del';
          if (side === 'LEFT' && oldLn === targetLine) isTarget = true;
        } else {
          oldLn++; newLn++; oldN = oldLn; newN = newLn; cls += ' pr-hunk-ctx';
          if ((side === 'RIGHT' && newLn === targetLine) ||
              (side === 'LEFT' && oldLn === targetLine)) isTarget = true;
        }
      }
      if (isTarget) cls += ' pr-hunk-target';
      return { cls: cls, text: line, oldN: oldN, newN: newN };
    });

    var COLLAPSE_AT = 15;
    var tooLong = rows.length > COLLAPSE_AT;
    var wrapCls = 'pr-comment-hunk-wrap' + (tooLong ? ' collapsed' : '');

    var html = '<div class="' + wrapCls + '">';
    if (tooLong) {
      html += '<button type="button" class="pr-hunk-expand-btn">'
           +  'Show full hunk (' + rows.length + ' lines)</button>';
    }
    html += '<pre class="pr-comment-hunk">';
    rows.forEach(function (r) {
      html += '<div class="' + r.cls + '">'
           +  '<span class="pr-hunk-ln pr-hunk-ln-old">' + r.oldN + '</span>'
           +  '<span class="pr-hunk-ln pr-hunk-ln-new">' + r.newN + '</span>'
           +  '<span class="pr-hunk-text">' + escHtml(r.text) + '</span>'
           +  '</div>';
    });
    html += '</pre>';
    html += '</div>';
    return html;
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
  }

  // ---- Merge controls (F3) ----

  function initMergeControls() {
    var btn = document.getElementById('btn-pr-merge');
    var menu = document.getElementById('pr-merge-menu');
    if (!btn || !menu) return;

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      menu.hidden = !menu.hidden;
    });
    A11y.dropdownMenu(btn, menu, 'button[data-strategy]');

    menu.addEventListener('click', function (e) {
      var target = e.target.closest('button[data-strategy]');
      if (!target) return;
      menu.hidden = true;
      mergePR(target.dataset.strategy);
    });

    // Dismiss menu on outside click
    document.addEventListener('click', function (e) {
      if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) {
        menu.hidden = true;
      }
    });
  }

  function mergeGateReason(pr, checks) {
    if (!pr) return 'No PR loaded';
    if (pr.state !== 'OPEN') return 'PR is ' + pr.state.toLowerCase();
    if (pr.isDraft) return 'PR is a draft';
    if (pr.mergeable === 'CONFLICTING') return 'PR has merge conflicts';
    if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'Changes requested';
    // mergeStateStatus values: BLOCKED, CLEAN, DIRTY, DRAFT, HAS_HOOKS, UNKNOWN, UNSTABLE, BEHIND
    if (pr.mergeStateStatus === 'DIRTY') return 'Branch has conflicts with base';
    if (pr.mergeStateStatus === 'BLOCKED') {
      // Refine: prefer a checks-based reason if available
      if (checks && Array.isArray(checks.checks)) {
        var failing = checks.checks.filter(function (c) { return (c.bucket || '').toLowerCase() === 'fail'; }).length;
        if (failing > 0) return failing + ' failing check' + (failing === 1 ? '' : 's');
      }
      return 'Blocked by branch protection';
    }
    if (pr.mergeStateStatus === 'BEHIND') return 'Branch is behind base';
    if (pr.mergeable === 'UNKNOWN' && !pr.mergeStateStatus) return 'Mergeability still computing';
    return null;
  }

  function updateMergeButton() {
    var btn = document.getElementById('btn-pr-merge');
    var menu = document.getElementById('pr-merge-menu');
    if (!btn) return;
    if (menu) menu.hidden = true;

    var reason = mergeGateReason(currentPR, currentChecks);
    // Its own id: the in-window PR review renders a #pr-merge-reason of its own earlier in the DOM.
    var reasonEl = document.getElementById('pr-panel-merge-reason');
    if (!reasonEl) {
      reasonEl = document.createElement('span');
      reasonEl.id = 'pr-panel-merge-reason';
      reasonEl.className = 'sr-only';
      btn.insertAdjacentElement('afterend', reasonEl);
    }
    btn.setAttribute('aria-describedby', reasonEl.id);
    // aria-disabled rather than disabled so keyboard users can still reach the button and hear why.
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    if (reason) {
      btn.setAttribute('aria-disabled', 'true');
      btn.title = reason;
      reasonEl.textContent = 'Merge unavailable: ' + reason;
      btn.classList.remove('ready');
    } else {
      btn.removeAttribute('aria-disabled');
      btn.title = 'Merge this PR';
      reasonEl.textContent = '';
      btn.classList.add('ready');
    }
  }

  async function mergePR(strategy) {
    if (!currentPR || !currentWorktreePath) return;
    var btn = document.getElementById('btn-pr-merge');
    var origText = btn.textContent;
    setBusy(btn, true);
    btn.textContent = 'Merging…';

    var result = await window.klaus.pr.merge(currentWorktreePath, currentPR.number, strategy);

    setBusy(btn, false);
    btn.textContent = origText;

    if (result.error) {
      window.toast.error('Merge failed: ' + result.error);
      updateMergeButton();
      return;
    }

    A11y.announce('PR merged');
    await loadPR();
  }

  // ---- F6 finding parser + Fix button wiring ----

  // Shared with pr-review.js via renderer/finding-parser.js (replaces a drifted
  // hand-synced copy). Fallback degrades to whole-text rendering if it's missing.
  var _FP = window.FindingParser || {
    parseReviewFindings: function (t) { return { preamble: t || '', findings: [], postamble: '' }; },
    severityOf: function () { return ''; },
  };
  var parseReviewFindings = _FP.parseReviewFindings;
  var severityOf = _FP.severityOf;

  function renderReviewContent(text) {
    var parsed = parseReviewFindings(text);
    var html = '';
    if (parsed.findings.length > 0) {
      html += '<div class="pr-ai-findings-header">';
      html += '<span class="pr-ai-findings-count">' + parsed.findings.length + ' finding' + (parsed.findings.length === 1 ? '' : 's') + '</span>';
      html += '<button type="button" class="pr-ai-fix-all-btn" title="Send all findings to the Claude terminal for this worktree">Fix all findings</button>';
      html += '</div>';
    }
    if (parsed.preamble) {
      html += '<div class="pr-ai-section"><div class="pr-ai-section-body">' + renderMarkdown(parsed.preamble) + '</div></div>';
    }
    parsed.findings.forEach(function (f, idx) {
      var sev = severityOf(f);
      var sevCls = sev ? ' pr-ai-finding-sev-' + sev.replace(/\s+/g, '-') : '';
      html += '<div class="pr-ai-finding' + sevCls + '" data-finding-index="' + idx + '">';
      html += '<div class="pr-ai-finding-body">' + renderMarkdown(f) + '</div>';
      html += '<div class="pr-ai-finding-actions">';
      html += '<button type="button" class="pr-ai-fix-btn" data-finding-index="' + idx + '" aria-label="Fix finding ' + (idx + 1) + '">Fix this</button>';
      html += '</div>';
      html += '</div>';
    });
    if (parsed.postamble) {
      html += '<div class="pr-ai-section pr-ai-postamble"><div class="pr-ai-section-body">' + renderMarkdown(parsed.postamble) + '</div></div>';
    }
    return html || ('<div class="pr-ai-section"><div class="pr-ai-section-body">' + renderMarkdown(text) + '</div></div>');
  }

  function wireFixButtons(container, reviewText) {
    var parsed = parseReviewFindings(reviewText);
    var fixAll = container.querySelector('.pr-ai-fix-all-btn');
    if (fixAll) {
      fixAll.addEventListener('click', function () {
        sendFix(buildFixAllPrompt(parsed.findings), fixAll);
      });
    }
    container.querySelectorAll('.pr-ai-fix-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = parseInt(btn.dataset.findingIndex, 10);
        if (isNaN(idx) || !parsed.findings[idx]) return;
        sendFix(buildFixSinglePrompt(parsed.findings[idx]), btn);
      });
    });
  }

  function buildFixSinglePrompt(finding) {
    return 'Please fix the following PR review finding. Read the file(s) referenced, ' +
      'trace the code path, and implement the suggested change. Prefer small, focused commits.\n\n' +
      finding + '\n';
  }

  function buildFixAllPrompt(findings) {
    var body = findings.map(function (f, i) { return '### Finding ' + (i + 1) + '\n\n' + f; }).join('\n\n');
    return 'Please address all of the following PR review findings, highest severity first. ' +
      'For each: read the referenced file(s), trace the code path, and implement the suggested change. ' +
      'Make focused commits — one per finding or per cluster of related findings.\n\n' + body + '\n';
  }

  function buildFixAllFromReviewPrompt(reviewText) {
    return 'Please address every issue, suggestion, and concern raised in the PR review below. ' +
      'Read the referenced file(s), trace the code paths, and implement the changes. ' +
      'Prioritize the highest-severity items first and make focused commits.\n\n' +
      '---\n\n' + reviewText + '\n';
  }

  async function sendFix(prompt, btn) {
    if (!currentWorktreePath) { window.toast.error('No worktree active.'); return; }
    var origText = btn ? btn.textContent : '';
    if (btn) { setBusy(btn, true); btn.textContent = 'Sending…'; }
    var result = await window.klaus.pr.fixInTerminal(currentWorktreePath, prompt);
    if (btn) { setBusy(btn, false); btn.textContent = origText; }
    if (result && result.error) {
      window.toast.error('Could not send to terminal: ' + result.error);
      return;
    }
    A11y.announce('Sent to terminal');
    if (btn) {
      btn.textContent = 'Sent ✓';
      setTimeout(function () { btn.textContent = origText; }, 2000);
    }
  }

  function renderCompletedReview(reviewText, savedAt) {
    var host = document.getElementById('pr-ai-review');
    if (!host) return;
    var parsed = parseReviewFindings(reviewText);
    var ageLabel = savedAt ? ' <span class="pr-ai-elapsed">saved ' + formatTime(savedAt) + '</span>' : '';
    var fixAllLabel = parsed.findings.length > 0
      ? 'Claude fix all (' + parsed.findings.length + ')'
      : 'Claude fix all';
    var headerFixBtn = reviewText && reviewText.trim()
      ? '<button type="button" class="pr-ai-fix-all-header-btn" title="Send the review to the Claude terminal for this worktree to fix">' + fixAllLabel + '</button>'
      : '';
    host.innerHTML = '<div class="pr-ai-review-card">'
      + '<div class="pr-ai-review-header">'
        + '<strong>Claude\'s PR Review</strong>' + ageLabel
        + headerFixBtn
        + '<button type="button" class="pr-ai-regen-btn" title="Re-run the review">Re-run</button>'
        + '<button type="button" class="pr-ai-discard-btn" title="Discard cached review">Discard</button>'
        + '<button type="button" class="pr-ai-review-close" title="Dismiss" aria-label="Dismiss">&times;</button>'
      + '</div>'
      + '<div class="pr-ai-review-body">' + renderReviewContent(reviewText) + '</div>'
      + '</div>';

    var bodyEl = host.querySelector('.pr-ai-review-body');
    wireFixButtons(bodyEl, reviewText);

    var headerFix = host.querySelector('.pr-ai-fix-all-header-btn');
    if (headerFix) {
      headerFix.addEventListener('click', function () {
        var prompt = parsed.findings.length > 0
          ? buildFixAllPrompt(parsed.findings)
          : buildFixAllFromReviewPrompt(reviewText);
        sendFix(prompt, headerFix);
      });
    }

    host.querySelector('.pr-ai-review-close').addEventListener('click', function () { host.innerHTML = ''; });
    host.querySelector('.pr-ai-regen-btn').addEventListener('click', function () { runAiReview(); });
    host.querySelector('.pr-ai-discard-btn').addEventListener('click', async function () {
      if (!currentPR) return;
      await window.klaus.prReviewCacheClear(currentWorktreePath, currentPR.number);
      host.innerHTML = '';
    });
  }

  function getCurrentPR() {
    return currentPR;
  }

  return { init: init, setWorktree: setWorktree, loadPR: loadPR, getCurrentPR: getCurrentPR };
})();
