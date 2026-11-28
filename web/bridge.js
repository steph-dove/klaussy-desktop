// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Browser side of browser mode. Loaded before /web/preload.js (the real
// preload.js, wrapped by web/helper.js), it provides what that file expects
// from require('electron'): contextBridge, ipcRenderer and webUtils, with
// ipcRenderer carried over a WebSocket to the local helper.
//
// It also answers the helper's dialog requests (message boxes, folder and save
// pickers) with in-page modals, since there are no native dialogs here.

(function () {
  'use strict';

  var TICKET_KEY = 'maussian.ticket';
  var WIN_KEY = 'maussian.win';
  var ATTEMPTS_KEY = 'maussian.signin';
  var KEY_UNSAVED_KEY = 'maussian.key-unsaved';
  var PORT_KEY = 'maussian.port';
  // The helper's default first port and how many it tries (web/helper.js); only
  // the probe uses them, since MAUSSIAN_PORT can move the helper elsewhere.
  var BASE_PORT = 43117;
  var PORT_TRIES = 10;

  // ---- signing in -------------------------------------------------------------
  // This browser holds a non-extractable ECDSA key in IndexedDB, registered
  // with the helper once through a one-time pairing code (#pair= in the
  // helper's link). To sign in it signs a fresh challenge and gets a session
  // ticket, kept in sessionStorage: it ends with the tab and with the helper
  // process, and a tab opened with window.open gets a copy. The app's scripts
  // need window.klaus before they run, so binding below is synchronous; with no
  // valid ticket yet, signing in happens asynchronously and the page reloads.
  function store(kind) { try { return window[kind]; } catch (_e) { return null; } }
  var session = store('sessionStorage');
  // Earlier builds kept a long-lived token; don't leave it behind.
  try {
    var local = store('localStorage');
    if (local) local.removeItem('maussian.token');
    if (session) session.removeItem('maussian.token');
  } catch (_e) { /* storage blocked */ }

  // A tab this page opens for a pop-out, Preferences or New Window carries only
  // the window it's for (#win=); it already has the ticket.
  var pairCode = location.hash.match(/(?:^#|&)pair=([A-Za-z0-9_-]{43})/);
  var forWin = location.hash.match(/(?:^#|&)win=(\d+)/);
  var linkPort = location.hash.match(/(?:^#|&)port=(\d{1,5})(?:&|$)/);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  var ticket = (session && session.getItem(TICKET_KEY)) || '';

  // The hosted build (web/pages.js) marks this tag; pages sit at <BASE>renderer/<page> either way.
  var HOSTED = !!(document.currentScript && document.currentScript.getAttribute('data-hosted') === '1');
  var BASE = location.pathname.slice(0, location.pathname.lastIndexOf('/renderer/') + 1) || '/';
  var port = null;
  if (HOSTED) {
    var savedPort = session && session.getItem(PORT_KEY);
    port = validPort(linkPort && linkPort[1]) || validPort(savedPort);
    if (linkPort && port && session) session.setItem(PORT_KEY, String(port));
  }
  function validPort(p) {
    var n = Number(p);
    return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null;
  }
  function helperUrl(p) {
    if (!HOSTED) return p;
    if (!port) throw Object.assign(new Error('Maussian’s port isn’t known yet'), { status: 0 });
    return 'http://127.0.0.1:' + port + p;
  }
  // The installer scripts/build-web-ui.js deploys beside the hosted UI. Fixed, not
  // from location: the helper it installs only accepts that host (web/guards.js).
  var INSTALL = 'curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh';
  // The last helper version that didn't say its version.
  var PRE_HANDSHAKE = '0.33.0';
  var OUTDATED = 'Maussian on this computer is older than this page. Update it with: maussian update';
  // The newest helper released, written into the hosted page by the build
  // (scripts/build-web-ui.js, from web/helper-release.json).
  var HELPER_RELEASE = (document.currentScript && document.currentScript.getAttribute('data-helper-release')) || '';
  // Hosted, a missing helper gets the install steps instead (showHostedConnect).
  var NOT_FOUND = 'Maussian isn’t running on this computer. Run this in a terminal, in your maussian-desktop folder:';
  // preload.js reads process.platform; the real value arrives with the bind.
  window.__maussianProcess = { platform: '', env: {}, versions: {} };
  // Nothing here needs the tab that opened this one.
  try { if (window.opener) window.opener = null; } catch (_e) { /* cross-origin opener */ }

  // A command in a grey box with a Copy button, and a line under it that says
  // what Copy did (screen readers don't announce a button's own text changing).
  function codeBlock(code) {
    var wrap = document.createElement('div');
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;align-items:stretch;margin:10px 0 0';
    var pre = document.createElement('pre');
    pre.textContent = code;
    pre.style.cssText = 'flex:1;margin:0;background:#f0efec;padding:10px 12px;border-radius:8px;font-size:14px;white-space:pre-wrap;word-break:break-all';
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', 'Copy command');
    copy.style.cssText = 'font:14px system-ui,sans-serif;padding:0 14px;border-radius:8px;border:1px solid #dddcd7;background:#fff;color:#1d1d1b;cursor:pointer';
    var status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.style.cssText = 'margin:6px 0 0;font-size:13px;color:#5c5b57;min-height:1em';
    copy.onclick = function () { copyCode(code, pre, copy, status); };
    row.appendChild(pre); row.appendChild(copy);
    wrap.appendChild(row);
    wrap.appendChild(status);
    return wrap;
  }

  function para(text, css) {
    var p = document.createElement('p');
    p.textContent = text;
    if (css) p.style.cssText = css;
    return p;
  }
  var NOTE_CSS = 'margin:16px 0 0;font-size:13px;color:#5c5b57';

  // Puts a card in place of the page. While loading, it waits for the parse,
  // so a later card can't be painted over by an earlier one.
  function paintCard(build) {
    var paint = function () {
      document.body.innerHTML = '';
      document.body.style.cssText = 'margin:0;font:15px/1.5 system-ui,sans-serif;background:#f6f5f2;color:#1d1d1b;display:flex;align-items:center;justify-content:center;min-height:100vh';
      var card = document.createElement('div');
      card.style.cssText = 'max-width:480px;margin:16px;padding:32px;background:#fff;border:1px solid #dddcd7;border-radius:12px';
      build(card);
      document.body.appendChild(card);
      // web/loading.js steps aside for the card.
      try { window.dispatchEvent(new Event('maussian:card')); } catch (_e) { /* old browser */ }
    };
    if (document.readyState !== 'loading') paint(); else document.addEventListener('DOMContentLoaded', paint);
  }

  // A full-page card in place of the app: the connect card, or a closed window.
  function showCard(title, text, code, note) {
    paintCard(function (card) {
      var h = document.createElement('h1');
      h.textContent = title;
      h.style.cssText = 'font-size:20px;margin:0 0 8px';
      card.appendChild(h);
      card.appendChild(para(text, 'margin:0'));
      if (code) card.appendChild(codeBlock(code));
      if (note) card.appendChild(para(note, NOTE_CSS));
    });
  }

  // Clipboard needs a secure context, which both the hosted page and 127.0.0.1
  // are; if it's refused anyway, select the text so a keystroke copies it.
  function copyCode(code, pre, button, status) {
    // One timer per button: a second click restarts it rather than racing it.
    var done = function (label, said) {
      button.textContent = label;
      status.textContent = said;
      clearTimeout(button._maussianReset);
      button._maussianReset = setTimeout(function () { button.textContent = 'Copy'; status.textContent = ''; }, 3000);
    };
    var select = function () {
      var range = document.createRange();
      range.selectNodeContents(pre);
      var sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      var keys = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '\u2318C' : 'Ctrl+C';
      done('Press ' + keys, 'The command is selected. Press ' + keys + ' to copy it.');
    };
    if (!navigator.clipboard || !navigator.clipboard.writeText) return select();
    navigator.clipboard.writeText(code).then(function () { done('Copied', 'Copied the command.'); }, select);
  }

  var CHECKOUT_NOTE = 'From a maussian-desktop checkout, npm run web -- --hosted does the same.';
  var UA = navigator.userAgent || '';
  // iPadOS asks for desktop pages with a Mac user agent; touch gives it away.
  var TOUCH_MAC = /Macintosh/.test(UA) && (navigator.maxTouchPoints || 0) > 1;
  var OS = /iPhone|iPad|iPod|Android/.test(UA) || TOUCH_MAC ? 'mobile'
    : /Windows/.test(UA) ? 'windows'
      : /Mac OS X|Macintosh/.test(UA) ? 'mac'
        : /Linux/.test(UA) ? 'linux' : 'other';
  // Where the helper can't run, the card points elsewhere and nothing watches.
  var CAN_INSTALL = OS === 'mac' || OS === 'linux';
  // Safari won't let an https page reach 127.0.0.1 at all.
  var SAFARI = /Safari\//.test(UA) && !/Chrome\/|Chromium\/|Edg\/|Firefox\/|CriOS\/|FxiOS\//.test(UA);

  function heading(card, text) {
    var h = document.createElement('h1');
    h.textContent = text;
    h.style.cssText = 'font-size:20px;margin:0 0 8px';
    card.appendChild(h);
  }

  // The card's last line, live: what this tab is waiting for.
  var connectLive = null;
  function addLive(card, text) {
    connectLive = para(text, 'margin:16px 0 0;padding-top:12px;border-top:1px solid #eeede9;font-size:13px;color:#5c5b57');
    connectLive.setAttribute('role', 'status');
    card.appendChild(connectLive);
  }
  function setConnectLive(text) { if (connectLive) connectLive.textContent = text; }

  var CONNECT_CARDS = {
    // Nothing answered: install it.
    missing: function (card) {
      heading(card, 'Connect your computer');
      card.appendChild(para('Maussian runs on your computer, next to your code. Install it once and this page connects to it.', 'margin:0'));
      if (SAFARI) {
        var warn = para('Safari can’t connect to Maussian on your computer. Open this page in Chrome, Edge or Firefox.',
          'margin:12px 0 0;padding:10px 12px;border-radius:8px;background:#fdf3e1;color:#6b4a0e');
        card.appendChild(warn);
      }
      var ol = document.createElement('ol');
      ol.style.cssText = 'margin:16px 0 0;padding-left:20px';
      var step = function (text) {
        var li = document.createElement('li');
        li.style.cssText = 'margin:0 0 12px';
        li.appendChild(para(text, 'margin:0'));
        ol.appendChild(li);
        return li;
      };
      step(OS === 'mac'
        ? 'Open Terminal: press ⌘ Space, type Terminal, and press Return.'
        : 'Open a terminal: press Ctrl+Alt+T, or find Terminal in your apps.');
      step('Paste this and press Return. It installs Maussian and opens it here, signed in:').appendChild(codeBlock(INSTALL));
      step('If your browser asks to let this page reach devices on your local network, click Allow. '
        + 'That’s how it talks to Maussian on your computer.');
      card.appendChild(ol);
      card.appendChild(para('Already installed? Run maussian start. ' + CHECKOUT_NOTE, NOTE_CSS));
      addLive(card, 'Waiting for Maussian on this computer…');
    },
    // It's running; the tab it opened is pairing this browser.
    unpaired: function (card) {
      heading(card, 'Almost there');
      card.appendChild(para('Maussian is running on this computer. It opened a new tab to finish signing in; '
        + 'once that’s done, this tab connects too.', 'margin:0'));
      card.appendChild(para('No new tab? Run this in a terminal:', 'margin:16px 0 0'));
      card.appendChild(codeBlock('maussian start'));
      addLive(card, 'Waiting for this browser to be paired…');
    },
    // A device the helper doesn't run on.
    elsewhere: function (card) {
      connectLive = null;
      heading(card, 'Maussian runs on your computer');
      card.appendChild(para(OS === 'windows'
        ? 'In the browser, Maussian connects to a small helper on your computer, which runs on macOS and Linux. On Windows, use the Maussian desktop app.'
        : 'In the browser, Maussian connects to a small helper on a Mac or Linux computer. Open this page there, or use the Maussian desktop app.', 'margin:0'));
      var a = document.createElement('a');
      a.href = 'https://maussian.ai';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Get the desktop app';
      a.style.cssText = 'display:inline-block;margin:16px 0 0;color:#1d1d1b;font-weight:600';
      card.appendChild(a);
    },
    // sessionStorage is blocked, so a sign-in can't outlive the reload.
    nostorage: function (card) {
      connectLive = null;
      heading(card, 'This browser is blocking storage');
      card.appendChild(para('Maussian keeps its sign-in in this tab’s storage, which the browser won’t allow here '
        + '(a private window, or a site-data setting). Allow site data for desktop.maussian.ai, or use a normal window.', 'margin:0'));
    },
  };

  // The hosted connect card. Repaints only when the state changes, so the
  // live line and any Copy feedback aren't reset by every check.
  var connectState = null;
  function showHostedConnect(state) {
    if (!CAN_INSTALL && state !== 'nostorage') state = 'elsewhere';
    if (state === connectState) return;
    connectState = state;
    paintCard(CONNECT_CARDS[state]);
  }

  // From a checkout, `npm run web` both starts the helper and opens this page
  // signed in. Hosted, a tab with no helper gets the install steps and waits
  // (watchForHelper); otherwise `maussian start` opens this page paired.
  function showConnect(reason, notFound) {
    if (!HOSTED) {
      return showCard('Connect your computer',
        reason || 'Maussian runs on your machine. Run this in a terminal, in your maussian-desktop folder, and it opens this page signed in:',
        'npm run web');
    }
    if (notFound) {
      showHostedConnect('missing');
      return watchForHelper();
    }
    showCard('Connect your computer', reason || 'Start Maussian with this in a terminal, and it opens this page signed in:',
      'maussian start', CHECKOUT_NOTE);
  }

  // Hosted, a tab showing the connect card keeps looking: for the helper, then
  // for this browser's key, which the tab the helper opened saves when it pairs
  // (IndexedDB is shared by every tab here). With both it signs in and loads,
  // so the tab someone started from carries on by itself, and so does a reload.
  // Only a 401 means that key is no good; anything else is tried again.
  var WATCH_EVERY_MS = 3000;
  var WATCH_FOR_MS = 30 * 60 * 1000;
  var watching = false;
  function watchForHelper() {
    if (watching || !CAN_INSTALL) return;
    if (!session) return showHostedConnect('nostorage');
    watching = true;
    var started = Date.now();
    var refusedKey = null;
    var later = function () {
      if (Date.now() - started > WATCH_FOR_MS) {
        watching = false;
        setConnectLive('Stopped waiting. Reload this page once Maussian is running.');
        connectState = null; // the next card painted is fresh
        return;
      }
      setTimeout(tick, WATCH_EVERY_MS);
    };
    var waitForPairing = function () {
      showHostedConnect('unpaired');
      setConnectLive('Waiting for this browser to be paired…');
      later();
    };
    var tick = function () {
      findHelper().then(function () {
        return loadKey().catch(function () { return null; }).then(function (rec) {
          if (!rec || !rec.browserId || !rec.privateKey || rec.browserId === refusedKey) return waitForPairing();
          setConnectLive('Connecting…');
          return signInWith(rec).then(function (t) {
            watching = false;
            session.setItem(TICKET_KEY, t);
            location.replace(location.pathname + location.search);
          }, function (err) {
            if (err && err.status === 401) refusedKey = rec.browserId; // unpaired, or another helper
            waitForPairing();
          });
        });
      }, function () {
        showHostedConnect('missing');
        later();
      });
    };
    tick();
  }

  function showClosed() {
    showCard('This window was closed', 'Maussian closed this window. You can close this tab.');
  }

  // ---- encoding (Uint8Array <-> base64, mirrored in web/helper.js) ----------
  function toB64(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(b64) {
    var s = atob(b64);
    var u8 = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  }
  function encode(obj) {
    return JSON.stringify(obj, function (_k, v) {
      if (v instanceof ArrayBuffer) v = new Uint8Array(v);
      if (v instanceof Uint8Array) return { __b64: toB64(v) };
      return v;
    });
  }
  function decode(text) {
    return JSON.parse(text, function (_k, v) {
      return v && typeof v.__b64 === 'string' && Object.keys(v).length === 1 ? fromB64(v.__b64) : v;
    });
  }

  function syncPost(url, body) {
    var x = new XMLHttpRequest();
    x.open('POST', helperUrl(url), false);
    x.setRequestHeader('Content-Type', 'application/json');
    x.setRequestHeader('X-Maussian-Ticket', ticket);
    x.send(encode(body));
    if (x.status !== 200) {
      var e = new Error(x.status === 401 ? 'Unauthorized' : 'Helper answered ' + x.status);
      e.status = x.status;
      throw e;
    }
    return decode(x.responseText);
  }

  function postJson(url, body) {
    return fetch(helperUrl(url), {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(function (r) {
      if (!r.ok) throw Object.assign(new Error('Helper answered ' + r.status), { status: r.status });
      return r.json();
    });
  }

  function b64url(buf) {
    return toB64(new Uint8Array(buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // The key record { browserId, privateKey } lives in IndexedDB, which stores a
  // non-extractable CryptoKey as is: usable here, never readable as bytes.
  function idb(mode, fn) {
    return new Promise(function (resolve, reject) {
      var open = indexedDB.open('maussian', 1);
      open.onupgradeneeded = function () { open.result.createObjectStore('keys'); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () {
        var db = open.result;
        var tx = db.transaction('keys', mode);
        var req = fn(tx.objectStore('keys'));
        tx.oncomplete = function () { db.close(); resolve(req && req.result); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      };
    });
  }
  // Rejects when IndexedDB itself fails, so a paired browser with a passing
  // storage error isn't mistaken for an unpaired one and paired again.
  function loadKey() {
    return idb('readonly', function (s) { return s.get('browser'); }).catch(function (err) {
      throw Object.assign(new Error('this browser’s storage isn’t available (' + (err && err.message || err) + ')'), { status: 0 });
    });
  }
  function saveKey(rec) { return idb('readwrite', function (s) { return s.put(rec, 'browser'); }); }

  function browserLabel() {
    var ua = navigator.userAgent;
    var name = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
      : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    var os = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
    return name + (os ? ' on ' + os : '');
  }

  function signInWith(rec) {
    return postJson('/__challenge', { browserId: rec.browserId }).then(function (c) {
      return crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, rec.privateKey, new TextEncoder().encode(c.challenge))
        .then(function (sig) {
          return postJson('/__session', { browserId: rec.browserId, challenge: c.challenge, signature: b64url(sig) });
        });
    }).then(function (r) { return r.ticket; });
  }

  function pair(code) {
    return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']).then(function (kp) {
      return crypto.subtle.exportKey('jwk', kp.publicKey).then(function (jwk) {
        return postJson('/__pair', { code: code, publicKey: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, label: browserLabel() });
      }).then(function (r) {
        var rec = { browserId: r.browserId, privateKey: kp.privateKey };
        // Without IndexedDB this still signs in now, but the key is gone with
        // the page: say so once the app is up, since next time needs a new link.
        return saveKey(rec).catch(function () {
          if (session) session.setItem(KEY_UNSAVED_KEY, '1');
        }).then(function () { return rec; });
      });
    });
  }

  // A paired browser signs in with its key. The pairing code is for one that
  // isn't paired yet, or was unpaired (--unpair-all).
  function signIn(code) {
    return loadKey().then(function (rec) {
      if (rec && rec.browserId && rec.privateKey) {
        return signInWith(rec).catch(function (err) {
          if (err.status === 401 && code) return pair(code).then(signInWith);
          throw err;
        });
      }
      if (!code) throw Object.assign(new Error('Not paired'), { status: 401 });
      return pair(code).then(signInWith);
    });
  }

  // The first of these requests is the one Chrome asks local network access for.
  function hello(p) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl && setTimeout(function () { ctl.abort(); }, 4000);
    var opts = { credentials: 'omit', cache: 'no-store', signal: ctl && ctl.signal };
    opts.targetAddressSpace = 'loopback';
    return fetch('http://127.0.0.1:' + p + '/__hello', opts).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (j) { return j && j.app === 'maussian' ? p : null; }, function () { return null; })
      .then(function (v) { if (timer) clearTimeout(timer); return v; });
  }
  function findHelper() {
    if (!HOSTED) return Promise.resolve();
    var order = [];
    if (port) order.push(port);
    for (var i = 0; i < PORT_TRIES; i++) if (BASE_PORT + i !== port) order.push(BASE_PORT + i);
    var next = function (k) {
      if (k >= order.length) return Promise.reject(Object.assign(new Error('Maussian isn’t running on this computer'), { status: 0, notRunning: true }));
      return hello(order[k]).then(function (found) { return found || next(k + 1); });
    };
    return next(0).then(function (found) {
      port = found;
      if (session) session.setItem(PORT_KEY, String(found));
    });
  }

  // Sign in, then reload so the app's scripts run against a live connection.
  // A few tries a minute at most, so a helper that keeps refusing can't loop.
  function takeAttempt() {
    var now = Date.now();
    var tries = [];
    try { tries = JSON.parse((session && session.getItem(ATTEMPTS_KEY)) || '[]').filter(function (t) { return now - t < 60000; }); } catch (_e) { tries = []; }
    if (!session || tries.length >= 3) return false;
    session.setItem(ATTEMPTS_KEY, JSON.stringify(tries.concat(now)));
    return true;
  }
  function signInAndReload() {
    if (HOSTED && !session) return showHostedConnect('nostorage');
    if (!takeAttempt()) return showConnect('Couldn’t sign in to Maussian from this tab. Start it again in a terminal:');
    showCard('Signing in', 'Connecting to Maussian on this computer\u2026');
    findHelper().then(function () { return signIn(pairCode && pairCode[1]); }).then(function (t) {
      session.setItem(TICKET_KEY, t);
      location.replace(location.pathname + location.search + (forWin ? '#win=' + forWin[1] : ''));
    }, function (err) {
      if (err && err.notRunning) return showConnect(NOT_FOUND, true);
      // Hosted, a helper that answered but didn't sign this tab in (not paired
      // yet, storage it can't open, a busy moment) is waited on and retried.
      if (HOSTED) { showHostedConnect('unpaired'); return watchForHelper(); }
      if (err && err.status === 401) return showConnect(null);
      showConnect('Couldn’t sign in to Maussian (' + (err && err.message || err) + '). Start it again in a terminal:');
    });
  }

  // ---- bind this tab to a window in the helper -------------------------------
  var bound;
  try {
    if (!ticket || (HOSTED && !port)) throw Object.assign(new Error('Not signed in'), { status: 401 });
    bound = forWin
      ? syncPost('/__bind', { winId: forWin[1], forWin: true })
      : syncPost('/__bind', { winId: session && session.getItem(WIN_KEY) });
  } catch (err) {
    window.__maussianRequire = function () { throw new Error('Maussian is not connected'); };
    // 410: the window this tab was opened for is gone (closed, or it waited too
    // long behind a popup blocker).
    if (err.status === 410) return showClosed();
    if (err.status !== 401 && !HOSTED) return showConnect(NOT_FOUND, true);
    // Hosted, a helper that restarted may be on another port: look again, and
    // keep the ticket, which still works if it's the same helper.
    if (err.status !== 401) {
      if (!takeAttempt()) return showConnect(NOT_FOUND, true);
      showCard('Connecting', 'Looking for Maussian on this computer\u2026');
      return findHelper().then(function () { location.reload(); }, function () { showConnect(NOT_FOUND, true); });
    }
    if (session) session.removeItem(TICKET_KEY);
    return signInAndReload();
  }
  // The sign-in cap isn't reset here: a helper that accepts the ticket but keeps
  // closing the socket (4401) would otherwise reload forever. It ages out instead.
  if (session) session.setItem(WIN_KEY, String(bound.winId));
  window.__maussianProcess.platform = String(bound.platform || '');
  // The helper we're talking to (helper.js /__bind), for feature checks
  // (has) and the update card. Helpers from before the handshake send neither
  // field: they're 0.33.0, and has() is true for anything.
  var helperHandles = Array.isArray(bound.handles) ? bound.handles : null;
  var HELPER = {
    version: typeof bound.version === 'string' ? bound.version : PRE_HANDSHAKE,
    // Whether a channel can be invoked; true when the helper didn't say.
    has: function (ch) { return !helperHandles || helperHandles.indexOf(ch) !== -1; },
  };
  window.__maussianHelper = HELPER;

  // An invoke the helper refused. "No handler registered" means the page is
  // newer than the helper: that gets a plain message and a code to check for.
  // (Calls always go to the helper; its own answer decides, so a channel
  // registered after /__bind still works.)
  function invokeError(ch, error) {
    var text = String(error || '');
    if (/No handler registered for/.test(text)) {
      return Object.assign(new Error("Error invoking remote method '" + ch + "': " + OUTDATED), { code: 'MAUSSIAN_HELPER_OUTDATED' });
    }
    return new Error("Error invoking remote method '" + ch + "': Error: " + text);
  }

  // x.y.z, compared by number; anything after a '-' is ignored.
  // x.y.z by number; a prerelease (x.y.z-rc1) comes before its release, and
  // two prereleases compare as text. Anything unparseable is never "below".
  function versionBelow(a, b) {
    var re = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/;
    var ma = re.exec(String(a));
    var mb = re.exec(String(b));
    if (!ma || !mb) return false;
    for (var i = 1; i <= 3; i++) {
      if (Number(ma[i]) !== Number(mb[i])) return Number(ma[i]) < Number(mb[i]);
    }
    if (ma[4] && !mb[4]) return true;
    if (!ma[4] || !mb[4]) return false;
    return ma[4] < mb[4];
  }

  // Hosted, a helper older than the newest release gets a small card saying
  // so, with the command that updates it. Dismissed per tab, per version.
  var UPDATE_KEY = 'maussian.update-dismissed';
  function offerUpdate() {
    if (!HOSTED || !HELPER_RELEASE || !versionBelow(HELPER.version, HELPER_RELEASE)) return;
    if (session && session.getItem(UPDATE_KEY) === HELPER_RELEASE) return;
    var box = document.createElement('div');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Maussian update');
    // Said once, politely; the card itself stays put until dismissed.
    box.setAttribute('aria-live', 'polite');
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;max-width:340px;padding:14px 16px;'
      + 'background:#fff;color:#1d1d1b;border:1px solid #dddcd7;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.18);'
      + 'font:14px/1.45 system-ui,sans-serif';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss');
    close.style.cssText = 'position:absolute;top:6px;right:8px;border:0;background:none;font-size:18px;cursor:pointer;color:#5c5b57';
    close.onclick = function () {
      if (session) session.setItem(UPDATE_KEY, HELPER_RELEASE);
      box.remove();
    };
    box.appendChild(close);
    box.appendChild(para('Maussian ' + HELPER_RELEASE + ' is out (this computer has ' + HELPER.version + '). '
      + 'Run this in a terminal to update; it restarts Maussian, so running agents stop:', 'margin:0 18px 0 0'));
    box.appendChild(codeBlock('maussian update'));
    document.body.appendChild(box);
  }
  // Show the page this window loads (a reloaded pop-out stays a pop-out), and a
  // secondary window's renderer reads ?secondary=1 at load: fix the URL before
  // any renderer script runs.
  var wantPath = BASE + 'renderer/' + (bound.page || 'index.html');
  if (location.pathname !== wantPath || (bound.query || '') !== location.search) {
    location.replace(wantPath + (bound.query || ''));
    window.__maussianRequire = function () { throw new Error('Reloading'); };
    return;
  }
  // Only on the page that stays (not one about to be replaced above).
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', offerUpdate); else offerUpdate();

  // ---- ipcRenderer over the socket -----------------------------------------
  var listeners = Object.create(null);
  var pending = Object.create(null);
  var queue = [];
  var seq = 0;
  var ws = null;
  var ready = false;
  var everConnected = false;
  var retries = 0;
  var banner = null;
  // Messages wait here while connecting or reconnecting. A helper that stays
  // away shouldn't grow this without limit.
  var QUEUE_MAX = 1000;

  // This script runs in <head>, before the page's own scripts register their
  // listeners, and the socket can be faster than they are. Events wait until
  // the document is parsed; in Electron a page never sees a message before then.
  var held = document.readyState === 'loading' ? [] : null;
  if (held) {
    document.addEventListener('DOMContentLoaded', function () {
      var list = held; held = null;
      list.forEach(function (e) { handleEvent(e[0], e[1]); });
    });
  }

  // Electron's 'did-finish-load', which main/ waits on before sending a
  // pop-out its task: once per page, when it has loaded and is connected.
  var loadedSent = false;
  function sendLoaded() {
    if (!loadedSent && ready && document.readyState === 'complete') loadedSent = trySend({ t: 'loaded' });
  }
  window.addEventListener('load', sendLoaded);

  function emit(ch, args) {
    var set = listeners[ch];
    if (!set) return;
    var event = { sender: ipcRenderer, senderId: 0 };
    set.slice().forEach(function (fn) {
      try { fn.apply(null, [event].concat(args || [])); } catch (e) { console.error('[bridge] listener for ' + ch + ' threw', e); }
    });
  }

  // Send now if the socket is open; returns false otherwise.
  function trySend(msg) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(encode(msg));
    return true;
  }

  function post(msg) {
    if (ready && trySend(msg)) return;
    if (queue.length >= QUEUE_MAX) {
      var p = msg.t === 'invoke' && pending[msg.id];
      if (p) {
        delete pending[msg.id];
        p.reject(new Error("Error invoking remote method '" + p.ch + "': Maussian is not connected"));
      }
      return;
    }
    queue.push(msg);
  }

  function setBanner(text) {
    if (!text) { if (banner) { banner.remove(); banner = null; } return; }
    if (!document.body) return;
    if (!banner) {
      banner = document.createElement('div');
      banner.setAttribute('role', 'status');
      banner.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483647;background:#1d1d1b;color:#fff;padding:8px 14px;border-radius:8px;font:13px system-ui,sans-serif';
      document.body.appendChild(banner);
    }
    banner.textContent = text;
  }

  function connect() {
    ws = new WebSocket(HOSTED ? 'ws://127.0.0.1:' + port + '/__ws'
      : (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/__ws');
    ws.onopen = function () {
      // resume: this page kept its terminals through a dropped connection, so
      // the helper resets and repaints them with what they missed.
      trySend({ t: 'hello', ticket: ticket, winId: bound.winId, resume: everConnected });
    };
    ws.onmessage = function (e) {
      var msg = decode(e.data);
      if (msg.t === 'welcome') {
        ready = true;
        everConnected = true;
        if (document.hasFocus()) markActive();
        retries = 0;
        setBanner(null);
        if (session && session.getItem(KEY_UNSAVED_KEY)) {
          session.removeItem(KEY_UNSAVED_KEY);
          setBanner('This browser couldn’t save its Maussian key, so next time it will need a new link from `npm run web`.');
          setTimeout(function () { setBanner(null); }, 10000);
        }
        var q = queue; queue = [];
        q.forEach(function (x) { post(x); });
        sendLoaded();
        return;
      }
      if (msg.t === 'res') {
        var p = pending[msg.id];
        if (!p) return;
        delete pending[msg.id];
        if (msg.ok) p.resolve(msg.value);
        else p.reject(invokeError(p.ch, msg.error));
        return;
      }
      if (msg.t === 'evt') {
        if (msg.ch === '__web:close') return closeTab(); // not worth holding
        if (held) held.push([msg.ch, msg.args]);
        else handleEvent(msg.ch, msg.args);
        return;
      }
      if (msg.t === 'req') return handleRequest(msg);
    };
    ws.onclose = function (e) {
      ready = false;
      Object.keys(pending).forEach(function (id) {
        pending[id].reject(new Error("Error invoking remote method '" + pending[id].ch + "': lost connection to Maussian"));
        delete pending[id];
      });
      if (e.code === 4401) {
        // The ticket died with a restarted helper, or this browser was unpaired.
        // Reloading signs in again with the key, or shows the connect card.
        if (session) session.removeItem(TICKET_KEY);
        return location.reload();
      }
      if (e.code === 4409 && session) {
        // Our window was taken or closed while we were away: bind afresh.
        session.removeItem(WIN_KEY);
        return location.reload();
      }
      setBanner(everConnected ? 'Lost connection to Maussian. Reconnecting…' : 'Connecting to Maussian…');
      // 1 s, 2 s, 4 s ... capped at 10 s.
      setTimeout(connect, Math.min(1000 * Math.pow(2, retries++), 10000));
    };
  }

  function handleEvent(ch, args) {
    if (ch === '__web:reload') return location.reload();
    if (ch === '__web:title') { document.title = args[0] || 'Maussian'; return; }
    if (ch === '__web:focus') { window.focus(); return; }
    if (ch === '__web:notification') return notify(args[0] || {});
    if (ch === '__web:error-box') { messageDialog('error', args[0] || {}); return; }
    if (ch === '__web:open-window') return openWindow(args[0] || {});
    if (ch === '__web:close') return closeTab();
    emit(ch, args);
  }

  // main/ opened a window. Open a tab for it, signed in with this tab's ticket
  // and bound to that window. It follows the click that asked for it, so popup
  // blockers allow it; if one doesn't, offer a button, which always works.
  function openWindow(w) {
    if (typeof w.path !== 'string' || w.path.indexOf('/renderer/') !== 0 || !Number.isInteger(w.winId)) return;
    var url = BASE + w.path.slice(1) + '#win=' + w.winId;
    if (window.open(url, '_blank')) return;
    trySend({ t: 'open-blocked', winId: w.winId });
    var box = el('div', 'position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;gap:12px;align-items:center;background:#1d1d1b;color:#fff;padding:10px 14px;border-radius:8px;font:13px system-ui,sans-serif');
    box.setAttribute('role', 'alert');
    box.appendChild(el('span', '', 'Your browser blocked ' + (w.title ? '“' + w.title + '”' : 'a new tab') + '.'));
    var open = el('button', 'font:13px system-ui,sans-serif;padding:4px 12px;border-radius:6px;border:0;background:#fff;color:#1d1d1b;cursor:pointer', 'Open it');
    open.type = 'button';
    open.onclick = function () { window.open(url, '_blank'); box.remove(); };
    var dismiss = el('button', 'font:13px system-ui,sans-serif;padding:4px 8px;border:0;background:none;color:#fff;cursor:pointer', '×');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label', 'Dismiss');
    dismiss.onclick = function () { box.remove(); };
    box.appendChild(open);
    box.appendChild(dismiss);
    document.body.appendChild(box);
    open.focus();
  }

  function notify(n) {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') { new Notification(n.title || 'Maussian', { body: n.body || '' }); return; }
    if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(function (p) {
        if (p === 'granted') new Notification(n.title || 'Maussian', { body: n.body || '' });
      });
    }
  }

  var ipcRenderer = {
    invoke: function (ch) {
      var args = Array.prototype.slice.call(arguments, 1);
      var id = ++seq;
      return new Promise(function (resolve, reject) {
        pending[id] = { resolve: resolve, reject: reject, ch: ch };
        post({ t: 'invoke', id: id, ch: ch, args: args });
      });
    },
    send: function (ch) {
      post({ t: 'send', ch: ch, args: Array.prototype.slice.call(arguments, 1) });
    },
    sendSync: function (ch) {
      return syncPost('/__sync', { winId: bound.winId, ch: ch, args: Array.prototype.slice.call(arguments, 1) }).value;
    },
    on: function (ch, fn) {
      (listeners[ch] = listeners[ch] || []).push(fn);
      return ipcRenderer;
    },
    once: function (ch, fn) {
      var wrapper = function () { ipcRenderer.removeListener(ch, wrapper); return fn.apply(null, arguments); };
      wrapper.__orig = fn;
      return ipcRenderer.on(ch, wrapper);
    },
    removeListener: function (ch, fn) {
      var set = listeners[ch];
      if (!set) return ipcRenderer;
      for (var i = set.length - 1; i >= 0; i--) {
        if (set[i] === fn || set[i].__orig === fn) { set.splice(i, 1); break; }
      }
      return ipcRenderer;
    },
    removeAllListeners: function (ch) {
      if (ch) delete listeners[ch]; else listeners = Object.create(null);
      return ipcRenderer;
    },
  };
  ipcRenderer.off = ipcRenderer.removeListener;
  ipcRenderer.addListener = ipcRenderer.on;

  var contextBridge = {
    exposeInMainWorld: function (name, api) {
      Object.defineProperty(window, name, { value: Object.freeze(api), configurable: false, writable: false });
    },
  };
  // Browsers never reveal a dropped file's path.
  var webUtils = { getPathForFile: function () { return ''; } };

  window.__maussianRequire = function (name) {
    if (name === 'electron') return { contextBridge: contextBridge, ipcRenderer: ipcRenderer, webUtils: webUtils };
    throw new Error("Cannot find module '" + name + "' in browser mode");
  };

  // The helper sends dialogs and new tabs to the tab in use. Real input says
  // which one that is; a background tab's calls don't.
  var lastActiveSent = 0;
  function markActive() {
    var now = Date.now();
    if (!ready || now - lastActiveSent < 1000) return;
    if (trySend({ t: 'focus' })) lastActiveSent = now;
  }
  window.addEventListener('focus', markActive);
  document.addEventListener('pointerdown', markActive, true);
  document.addEventListener('keydown', markActive, true);
  // Leaving on purpose (close, reload, navigate): the helper can close this
  // window soon. A dropped socket without this keeps the window much longer.
  window.addEventListener('pagehide', function () { trySend({ t: 'unloading' }); });

  // window.close() only works for tabs a script opened; otherwise say so.
  function closeTab() {
    window.close();
    setTimeout(showClosed, 300);
  }

  // ---- dialogs ------------------------------------------------------------
  // The helper waits on a dialog for as long as the person takes; a tab that
  // goes away fails the request on the helper's side (TabSocket.failPending).
  function handleRequest(msg) {
    var work = msg.method === 'dialog' ? showDialog(msg.params.kind, msg.params.opts || {})
      : Promise.reject(new Error('Unknown request ' + msg.method));
    work.then(function (value) {
      if (!trySend({ t: 'res', id: msg.id, ok: true, value: value })) console.warn('[bridge] dialog answered after the connection dropped');
    }, function (err) {
      trySend({ t: 'res', id: msg.id, ok: false, error: String(err && err.message || err) });
    });
  }

  function el(tag, css, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text != null) n.textContent = text;
    return n;
  }

  var BTN = 'font:13px system-ui,sans-serif;padding:6px 14px;border-radius:6px;border:1px solid #c9c8c2;background:#fff;color:#1d1d1b;cursor:pointer';
  var BTN_MAIN = 'font:13px system-ui,sans-serif;padding:6px 14px;border-radius:6px;border:1px solid #1d1d1b;background:#1d1d1b;color:#fff;cursor:pointer';
  var INPUT = 'font:13px ui-monospace,monospace;padding:8px;border:1px solid #c9c8c2;border-radius:6px;width:100%;box-sizing:border-box';
  var dialogSeq = 0;

  var FOCUSABLE = 'button, input, [tabindex="0"]';

  // A modal: labelled by its own title, Tab kept inside it, and focus handed
  // back to whatever had it when the modal closes. It usually opens over one of
  // the app's own modals (the picker behind Browse), whose focus trap would pull
  // Tab back into itself; in Electron a native dialog sits outside the page, so
  // this one takes Tab at the document, in the capture phase, before that trap
  // sees it.
  function modal(title) {
    var id = 'maussian-dialog-' + (++dialogSeq);
    var returnFocus = document.activeElement;
    var overlay = el('div', 'position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center');
    var box = el('div', 'width:min(520px,calc(100vw - 32px));max-height:80vh;display:flex;flex-direction:column;gap:12px;background:#fff;color:#1d1d1b;border-radius:12px;padding:20px;font:14px/1.45 system-ui,sans-serif;box-sizing:border-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    var h = el('h2', 'margin:0;font-size:16px', title || 'Maussian');
    h.id = id + '-title';
    box.setAttribute('aria-labelledby', h.id);
    box.appendChild(h);
    var trapTab = function (e) {
      if (e.key !== 'Tab' || !document.body.contains(overlay)) return;
      var items = Array.prototype.filter.call(box.querySelectorAll(FOCUSABLE), function (n) { return !n.disabled; });
      if (!items.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      var i = items.indexOf(document.activeElement);
      var next = i === -1 ? 0 : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener('keydown', trapTab, true);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    return {
      id: id,
      overlay: overlay,
      box: box,
      close: function () {
        document.removeEventListener('keydown', trapTab, true);
        overlay.remove();
        if (returnFocus && typeof returnFocus.focus === 'function' && document.contains(returnFocus)) returnFocus.focus();
      },
    };
  }

  function labelledInput(d, labelText, suffix) {
    var label = el('label', 'font-size:13px;color:#55544f', labelText);
    var input = el('input', INPUT);
    input.id = d.id + '-' + suffix;
    label.htmlFor = input.id;
    d.box.appendChild(label);
    d.box.appendChild(input);
    return input;
  }

  function buttonsRow() { return el('div', 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap'); }

  function showDialog(kind, opts) {
    if (kind === 'message' || kind === 'error') return messageDialog(kind, opts);
    if (kind === 'open') return openDialog(opts);
    if (kind === 'save') return saveDialog(opts);
    return Promise.reject(new Error('Unknown dialog ' + kind));
  }

  function messageDialog(kind, opts) {
    return new Promise(function (resolve) {
      var buttons = opts.buttons && opts.buttons.length ? opts.buttons : ['OK'];
      var cancelId = opts.cancelId != null ? opts.cancelId : (kind === 'error' ? 0 : buttons.length - 1);
      var d = modal(opts.title || (kind === 'error' ? 'Error' : 'Maussian'));
      if (opts.message) d.box.appendChild(el('p', 'margin:0;font-weight:600', opts.message));
      if (opts.detail) d.box.appendChild(el('p', 'margin:0;white-space:pre-wrap;color:#55544f', opts.detail));
      var check = null;
      if (opts.checkboxLabel) {
        var label = el('label', 'display:flex;gap:8px;align-items:center');
        check = el('input');
        check.type = 'checkbox';
        check.checked = !!opts.checkboxChecked;
        label.appendChild(check);
        label.appendChild(document.createTextNode(opts.checkboxLabel));
        d.box.appendChild(label);
      }
      var row = buttonsRow();
      var done = function (i) {
        document.removeEventListener('keydown', onKey, true);
        d.close();
        resolve({ response: i, checkboxChecked: check ? check.checked : false });
      };
      var onKey = function (e) { if (e.key === 'Escape') { e.stopPropagation(); done(cancelId); } };
      document.addEventListener('keydown', onKey, true);
      var defaultId = opts.defaultId != null ? opts.defaultId : 0;
      buttons.forEach(function (text, i) {
        var b = el('button', i === defaultId ? BTN_MAIN : BTN, text);
        b.type = 'button';
        b.onclick = function () { done(i); };
        row.appendChild(b);
        if (i === defaultId) setTimeout(function () { b.focus(); }, 0);
      });
      d.box.appendChild(row);
    });
  }

  function openDialog(opts) {
    var props = opts.properties || [];
    var wantDir = props.indexOf('openDirectory') !== -1;
    var wantFile = props.indexOf('openFile') !== -1 || !wantDir;
    return new Promise(function (resolve) {
      var d = modal(opts.title || (wantDir ? 'Choose a folder' : 'Choose a file'));
      var input = labelledInput(d, 'Path (press Enter to go there)', 'path');
      var listLabel = el('div', 'font-size:13px;color:#55544f', wantFile ? 'Folders and files' : 'Folders');
      listLabel.id = d.id + '-list-label';
      var list = el('ul', 'list-style:none;margin:0;padding:0;overflow:auto;flex:1;min-height:200px;border:1px solid #e3e2dd;border-radius:6px');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-labelledby', listLabel.id);
      var current = null;
      var chosenFile = null;

      // One option in the Tab order at a time; arrows move between them.
      function options() { return Array.prototype.slice.call(list.querySelectorAll('[role=option]')); }
      function select(li) {
        options().forEach(function (o) {
          var on = o === li;
          o.setAttribute('aria-selected', on ? 'true' : 'false');
          o.tabIndex = on ? 0 : -1;
          o.style.background = on ? '#f0efec' : '';
        });
        if (li) li.focus();
      }

      function item(label, activate, bold) {
        var li = el('li', 'padding:6px 10px;cursor:pointer;' + (bold ? 'font-weight:600' : ''), label);
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.tabIndex = -1;
        li.onclick = function () { select(li); activate(); };
        li.onkeydown = function (e) {
          var all = options();
          var i = all.indexOf(li);
          if (e.key === 'Enter') { e.preventDefault(); activate(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); select(all[Math.min(i + 1, all.length - 1)]); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); select(all[Math.max(i - 1, 0)]); }
          else if (e.key === 'Home') { e.preventDefault(); select(all[0]); }
          else if (e.key === 'End') { e.preventDefault(); select(all[all.length - 1]); }
        };
        list.appendChild(li);
      }

      function load(dir) {
        ipcRenderer.invoke('__web:list-dir', dir).then(function (r) {
          current = r;
          chosenFile = null;
          input.value = r.path;
          input.removeAttribute('aria-invalid');
          input.style.borderColor = '';
          list.innerHTML = '';
          if (r.parent) item('↑ ..', function () { load(r.parent); });
          r.dirs.forEach(function (name) { item(name + r.sep, function () { load(r.path + r.sep + name); }, true); });
          if (wantFile) r.files.forEach(function (name) {
            item(name, function () { chosenFile = r.path + r.sep + name; input.value = chosenFile; });
          });
          var first = options()[0];
          if (first) first.tabIndex = 0;
        }, function (err) {
          input.style.borderColor = '#c0392b';
          input.setAttribute('aria-invalid', 'true');
          input.title = err.message;
        });
      }

      input.onkeydown = function (e) {
        if (e.key === 'Enter') load(input.value);
        if (e.key === 'ArrowDown') { e.preventDefault(); select(options()[0]); }
      };
      var row = buttonsRow();
      var cancel = el('button', BTN, 'Cancel');
      var ok = el('button', BTN_MAIN, opts.buttonLabel || (wantDir ? 'Choose folder' : 'Open'));
      cancel.type = ok.type = 'button';
      var done = function (result) {
        document.removeEventListener('keydown', onKey, true);
        d.close();
        resolve(result);
      };
      var onKey = function (e) { if (e.key === 'Escape') { e.stopPropagation(); done({ canceled: true, filePaths: [] }); } };
      document.addEventListener('keydown', onKey, true);
      cancel.onclick = function () { done({ canceled: true, filePaths: [] }); };
      ok.onclick = function () {
        var picked = chosenFile || (wantDir && current ? current.path : input.value);
        done(picked ? { canceled: false, filePaths: [picked] } : { canceled: true, filePaths: [] });
      };
      row.appendChild(cancel);
      row.appendChild(ok);
      d.box.appendChild(listLabel);
      d.box.appendChild(list);
      d.box.appendChild(row);
      load(opts.defaultPath || bound.home);
      setTimeout(function () { input.focus(); }, 0);
    });
  }

  function saveDialog(opts) {
    return new Promise(function (resolve) {
      var d = modal(opts.title || 'Save as');
      var input = labelledInput(d, 'Save to', 'path');
      input.value = opts.defaultPath || bound.home;
      var row = buttonsRow();
      var cancel = el('button', BTN, 'Cancel');
      var ok = el('button', BTN_MAIN, opts.buttonLabel || 'Save');
      cancel.type = ok.type = 'button';
      var done = function (r) { d.close(); resolve(r); };
      cancel.onclick = function () { done({ canceled: true, filePath: undefined }); };
      ok.onclick = function () { done(input.value ? { canceled: false, filePath: input.value } : { canceled: true }); };
      input.onkeydown = function (e) {
        if (e.key === 'Enter') ok.onclick();
        if (e.key === 'Escape') cancel.onclick();
      };
      row.appendChild(cancel);
      row.appendChild(ok);
      d.box.appendChild(row);
      setTimeout(function () { input.focus(); input.select(); }, 0);
    });
  }

  connect();
})();
