// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The checks web/helper.js runs on every request, kept free of server state so
// test/util/web-guards.test.js can cover them directly.

const fs = require('fs');
const path = require('path');

// Host: blocks DNS rebinding (an attacker's hostname resolving to 127.0.0.1).
function hostOk(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

// Origin: only the helper's own page, or the hosted UI, may open the socket or POST.
function originOk(origin, port, hosted = []) {
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`
    || (typeof origin === 'string' && hosted.includes(origin));
}

// MAUSSIAN_WEB_UI replaces the hosted UI (staging, or a local server while testing): https, or http on this machine.
const HOSTED_UI = 'https://desktop.maussian.ai/desktop/renderer/index.html';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
function hostedUi(env = process.env) {
  const raw = env.MAUSSIAN_WEB_UI || HOSTED_UI;
  let u;
  try { u = new URL(raw); } catch { throw new Error(`MAUSSIAN_WEB_UI isn't a URL: ${raw}`); }
  const ok = u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
  if (!ok || u.username || u.password || u.hash) {
    throw new Error('MAUSSIAN_WEB_UI must be an https URL (or http on 127.0.0.1/localhost), with no user or #fragment');
  }
  return { url: u.href, origin: u.origin };
}

// Chrome's local network check rides on the CORS preflight (Access-Control-Request-Private-Network).
function corsHeaders(origin, hosted, { preflight = false, privateNetwork = false } = {}) {
  if (typeof origin !== 'string' || !hosted.includes(origin)) return null;
  const h = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  if (preflight) {
    h['Access-Control-Allow-Methods'] = 'GET, POST';
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Maussian-Ticket';
    h['Access-Control-Max-Age'] = '600';
    if (privateNetwork) h['Access-Control-Allow-Private-Network'] = 'true';
  }
  return h;
}

// The one ipcMain.on channel the renderer reaches synchronously (preload.js).
const SYNC_CHANNELS = new Set(['get-providers-sync']);

// Decode a request path. null for anything malformed: a bad %-escape, a NUL
// byte, or a backslash (a path separator on Windows).
function decodePath(pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return null; }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  return rel.replace(/^\/+/, '');
}

// The real file a static request may read, or null. A file qualifies only if,
// after resolving every symlink, it is still inside one of `roots` (each a file
// or a folder ending in '/', relative to `root`).
function resolveStatic(root, rel, roots, realpath = fs.realpathSync.native) {
  let realRoot;
  let real;
  try {
    realRoot = realpath(root);
    real = realpath(path.resolve(root, rel));
  } catch {
    return null;
  }
  const inside = path.relative(realRoot, real);
  if (!inside || inside.startsWith('..' + path.sep) || inside === '..' || path.isAbsolute(inside)) return null;
  const posix = inside.split(path.sep).join('/');
  const allowed = roots.some((r) => (r.endsWith('/') ? posix.startsWith(r) : posix === r));
  return allowed ? real : null;
}

module.exports = { hostOk, originOk, HOSTED_UI, hostedUi, corsHeaders, SYNC_CHANNELS, decodePath, resolveStatic };
