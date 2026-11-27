#!/usr/bin/env node
// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Checks the CSP header the CDN sends with each hosted page. The hosted pages
// carry no CSP of their own (web/pages.js takes the <meta> tag out), so this
// header is their whole policy; .github/workflows/web-ui.yml runs this before
// uploading and stops if any page lacks it.
//
//   node scripts/check-hosted-csp.js [base]    default: https://desktop.maussian.ai/desktop/

const https = require('https');
const { HELPER_CONNECT } = require('../web/pages');
const { PAGES } = require('../web/window-policy');

// Directive -> sources it must have (connect-src) or be exactly (the rest).
const MUST_INCLUDE = { 'connect-src': ["'self'", ...HELPER_CONNECT.split(' ')] };
const MUST_BE = { 'object-src': ["'none'"], 'base-uri': ["'none'"], 'frame-ancestors': ["'none'"] };
const MUST_HAVE = ['default-src', 'script-src'];

function parseCsp(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !(name.toLowerCase() in out)) out[name.toLowerCase()] = sources;
  }
  return out;
}

// The problems with a policy, or [] when it's what the hosted pages need.
function cspProblems(header) {
  if (!header) return ['no Content-Security-Policy header'];
  const csp = parseCsp(header);
  const problems = [];
  for (const d of MUST_HAVE) if (!csp[d]) problems.push(`no ${d}`);
  for (const [d, want] of Object.entries(MUST_INCLUDE)) {
    const missing = want.filter((s) => !(csp[d] || []).includes(s));
    if (missing.length) problems.push(`${d} lacks ${missing.join(' ')}`);
  }
  for (const [d, want] of Object.entries(MUST_BE)) {
    if ((csp[d] || []).join(' ') !== want.join(' ')) problems.push(`${d} isn't ${want.join(' ')}`);
  }
  return problems;
}

function fetchCsp(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      res.resume();
      if (res.statusCode !== 200) return reject(new Error(`${url}: HTTP ${res.statusCode}`));
      resolve(res.headers['content-security-policy']);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`${url}: no answer in ${timeoutMs / 1000} s`)));
    req.on('error', reject);
  });
}

async function main(base) {
  let failed = false;
  for (const page of PAGES) {
    const url = new URL(`renderer/${page}`, base).href;
    const problems = cspProblems(await fetchCsp(url));
    if (problems.length) failed = true;
    console.log(`${problems.length ? '✗' : '✓'} ${url}${problems.length ? `: ${problems.join('; ')}` : ''}`);
  }
  if (failed) throw new Error('the CDN\'s CSP header doesn\'t cover every hosted page; not deploying');
}

if (require.main === module) {
  main(process.argv[2] || 'https://desktop.maussian.ai/desktop/').catch((err) => {
    console.error(`check-hosted-csp: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { parseCsp, cspProblems };
