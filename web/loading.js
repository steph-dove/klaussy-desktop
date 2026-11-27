// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The loading screen for browser mode: the first script on every page
// (web/pages.js puts it ahead of the bridge), so it paints before the 70-odd
// scripts behind it load. A bobbing mouse, falling snow, a progress bar that
// counts those scripts (data-scripts, from web/pages.js) and a tip every few
// seconds. It goes when the page has loaded, or when web/bridge.js paints a
// card instead (the 'maussian:card' event). It waits 250 ms before showing, so
// a page that loads at once (the helper's own, on 127.0.0.1) never flashes it.

(function () {
  'use strict';

  var me = document.currentScript;
  var total = Number(me && me.getAttribute('data-scripts')) || 0;
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var TIPS = [
    'Every task gets its own git worktree, so agents never trip over each other’s changes.',
    'Run several agents at once. Maussian lets you know as each one finishes.',
    'Switching agents mid-task? Maussian writes a handoff brief so the next one picks up where the last left off.',
    'The PR button pulls a pull request in for review: inline comments, CI checks and an AI review in one place.',
    'The command palette searches every action, which beats hunting through menus.',
    'Connect an MCP server once (GitHub, Linear, Notion and more) and every agent you use gets it.',
    'Stage single lines, commit, push and open a pull request from the diff panel.',
    'Highlight code in a diff and click Explain to have it walked through.',
    'Your code stays on your computer. This page only talks to Maussian on 127.0.0.1.',
    'Pop any task out into its own window, to keep it on a second screen.',
  ];

  var CSS = ''
    + '#maussian-loading{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;'
    + 'background:radial-gradient(ellipse at 50% 35%,#1b2033 0%,#0d1018 70%);color:#e9e9ee;'
    + 'font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden;opacity:0;transition:opacity .35s ease}'
    + '#maussian-loading.shown{opacity:1}'
    + '#maussian-loading.gone{opacity:0;pointer-events:none}'
    + '#maussian-loading .ml-card{position:relative;z-index:1;width:min(420px,calc(100vw - 32px));text-align:center}'
    + '#maussian-loading .ml-mouse{width:96px;height:96px;filter:drop-shadow(0 10px 24px rgba(215,243,74,.25));animation:ml-bob 2.4s ease-in-out infinite}'
    + '#maussian-loading .ml-name{margin:14px 0 2px;font-size:22px;font-weight:650;letter-spacing:.01em}'
    + '#maussian-loading .ml-status{margin:0;color:#a9abb8;font-size:14px}'
    + '#maussian-loading .ml-bar{height:6px;margin:22px auto 0;width:220px;border-radius:999px;background:rgba(255,255,255,.08);overflow:hidden}'
    + '#maussian-loading .ml-fill{height:100%;width:4%;border-radius:999px;background:linear-gradient(90deg,#8b7cf6,#d7f34a);transition:width .3s ease}'
    + '#maussian-loading .ml-tip{min-height:66px;margin:26px 0 0;padding:14px 16px;border:1px solid rgba(255,255,255,.08);border-radius:12px;'
    + 'background:rgba(19,23,36,.92);color:#cfd0da;font-size:14px;transition:opacity .4s ease}'
    + '#maussian-loading .ml-tip b{display:block;margin-bottom:4px;color:#d7f34a;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase}'
    + '#maussian-loading .ml-flake{position:absolute;top:-12px;border-radius:50%;background:#fff;pointer-events:none;'
    + 'animation:ml-fall linear infinite,ml-sway ease-in-out infinite alternate}'
    + '@keyframes ml-bob{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-8px) rotate(2deg)}}'
    + '@keyframes ml-fall{to{top:105vh}}'
    + '@keyframes ml-sway{from{margin-left:-14px}to{margin-left:14px}}'
    + '@media (prefers-reduced-motion:reduce){#maussian-loading .ml-mouse{animation:none}#maussian-loading .ml-flake{display:none}}';

  var root = document.createElement('div');
  root.id = 'maussian-loading';
  root.setAttribute('aria-busy', 'true');
  var style = document.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);

  // Snow: plain elements, so it costs the page nothing it's busy with.
  if (!reduced) {
    for (var i = 0; i < 42; i++) {
      var f = document.createElement('div');
      f.className = 'ml-flake';
      var size = 2 + Math.random() * 4;
      f.style.cssText = 'left:' + (Math.random() * 100) + '%;width:' + size + 'px;height:' + size + 'px;opacity:' + (0.25 + Math.random() * 0.55)
        + ';animation-duration:' + (7 + Math.random() * 9) + 's,' + (2 + Math.random() * 3) + 's'
        + ';animation-delay:-' + (Math.random() * 14) + 's,-' + (Math.random() * 3) + 's';
      root.appendChild(f);
    }
  }

  var card = document.createElement('div');
  card.className = 'ml-card';
  var mouse = document.createElement('img');
  mouse.className = 'ml-mouse';
  mouse.src = 'mouse.png';
  mouse.alt = '';
  var name = document.createElement('div');
  name.className = 'ml-name';
  name.textContent = 'Maussian';
  var status = document.createElement('p');
  status.className = 'ml-status';
  status.setAttribute('role', 'status');
  var bar = document.createElement('div');
  bar.className = 'ml-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Loading Maussian');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  var fill = document.createElement('div');
  fill.className = 'ml-fill';
  bar.appendChild(fill);
  var tip = document.createElement('div');
  tip.className = 'ml-tip';
  var tipHead = document.createElement('b');
  tipHead.textContent = 'Tip';
  var tipText = document.createElement('span');
  tip.appendChild(tipHead);
  tip.appendChild(tipText);
  card.appendChild(mouse);
  card.appendChild(name);
  card.appendChild(status);
  card.appendChild(bar);
  card.appendChild(tip);
  root.appendChild(card);
  // On <html>, not <body>: there's no body yet, and the bridge's cards replace its contents.
  document.documentElement.appendChild(root);

  // Shown after a beat, and only then announced: a status that's already set
  // when it appears isn't read out.
  var shownTimer = setTimeout(function () {
    root.className = 'shown';
    status.textContent = 'Loading Maussian. Getting your workspace ready…';
  }, 250);

  var next = Math.floor(Math.random() * TIPS.length);
  function showTip() {
    tipText.textContent = TIPS[next % TIPS.length];
    next++;
  }
  showTip();
  var swapTimer = null;
  var tipTimer = setInterval(function () {
    tip.style.opacity = '0';
    swapTimer = setTimeout(function () { showTip(); tip.style.opacity = '1'; }, 400);
  }, 6000);

  // Progress: the page's own scripts fetched, out of its <script src> tags
  // (data-scripts). Only fetches made while the page is still being parsed
  // count, so the modules Monaco's loader pulls in later don't run it past the
  // end; it's held short of full until the page has loaded.
  var seen = {};
  var loaded = 0;
  function setProgress(fraction) {
    var pct = Math.max(4, Math.min(100, Math.round(fraction * 100)));
    fill.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(pct));
  }
  var observer = null;
  if (total && typeof PerformanceObserver === 'function') {
    try {
      observer = new PerformanceObserver(function (list) {
        if (document.readyState !== 'loading') return;
        list.getEntries().forEach(function (e) {
          if (e.initiatorType !== 'script' || seen[e.name]) return;
          seen[e.name] = true;
          loaded++;
        });
        setProgress(Math.min(0.95, loaded / total));
      });
      observer.observe({ type: 'resource', buffered: true });
    } catch (_e) { observer = null; }
  }

  // The page behind can't be tabbed into or read while this covers it.
  function hidePage(on) {
    if (!document.body) return;
    if (on) document.body.setAttribute('inert', '');
    else document.body.removeAttribute('inert');
  }

  var finished = false;
  var giveUp = null;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(shownTimer);
    clearTimeout(giveUp);
    clearTimeout(swapTimer);
    clearInterval(tipTimer);
    if (observer) observer.disconnect();
    setProgress(1);
    root.removeAttribute('aria-busy');
    hidePage(false);
    // Never shown (a fast load): just go.
    if (root.className !== 'shown') return root.remove();
    root.className = 'shown gone';
    setTimeout(function () { root.remove(); }, 400);
  }
  window.addEventListener('maussian:card', finish);
  if (document.readyState === 'complete') {
    finish();
  } else {
    window.addEventListener('load', finish);
    document.addEventListener('DOMContentLoaded', function () { if (!finished) hidePage(true); });
    // A request that never finishes mustn't leave the page covered.
    giveUp = setTimeout(finish, 30000);
  }
})();
