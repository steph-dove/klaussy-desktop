#!/usr/bin/env node
// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Publishes the standalone helper archives built locally by scripts/build-helper.js,
// and records their checksums for the installer.
//
//   npm run build:helper -- --platform darwin-arm64   # once per platform, into dist/
//   npm run release:helper [-- --dir dist] [-- --replace]
//
// Uploads every maussian-helper-<version>-*.tar.gz in dist/ to the release
// helper-v<version> in the publish repo (created as a prerelease, so the
// download page's releases/latest is untouched), then writes
// web/helper-release.json. Commit that file; once main deploys the hosted UI,
// desktop.maussian.ai/desktop/install.sh installs these archives.
//
// The release repo only holds releases, so its tag sits on its own branch; the
// release notes link the maussian-desktop commit the archives were built from.
//
// An archive already on the release with the same bytes is skipped, so a run
// cut short can be run again. One with different bytes isn't replaced: a
// deployed installer may hold its checksum. --replace does it anyway (then
// deploy the new checksums promptly); a new version is the better fix.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { PLATFORMS } = require('./build-helper');
const { FILE: MANIFEST, validateRelease } = require('./helper-release');

const ROOT = path.join(__dirname, '..');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// The archives for this version in dir, each checked against the .sha256 the build wrote.
function findArchives(dir, version) {
  const found = {};
  for (const platform of PLATFORMS) {
    const file = path.join(dir, `maussian-helper-${version}-${platform}.tar.gz`);
    if (!fs.existsSync(file)) continue;
    const listed = fs.existsSync(`${file}.sha256`) ? fs.readFileSync(`${file}.sha256`, 'utf8').split(/\s+/)[0] : '';
    const sum = sha256(file);
    if (listed !== sum) throw new Error(`${path.basename(file)} doesn't match its .sha256; build it again`);
    found[platform] = { file, sum };
  }
  return found;
}

// A new version starts a new list; the same version keeps platforms uploaded earlier.
function nextManifest(current, version, url, sums) {
  const kept = current && current.version === version ? current.sha256 || {} : {};
  return { version, url, sha256: { ...kept, ...sums } };
}

function gh(args, opts = {}) {
  return execFileSync('gh', args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
}

// The release's assets as { name: sha256 hex }, or null when there's no such
// release. Any other failure (network, auth, a wrong repo) is thrown, not
// taken for "missing".
function releaseAssets(repo, tag, run = gh) {
  let release;
  try {
    release = JSON.parse(run(['api', `repos/${repo}/releases/tags/${tag}`]));
  } catch (err) {
    if (/HTTP 404/.test(String(err.stderr || err.message))) return null;
    throw new Error(`couldn't read ${repo} ${tag}: ${String(err.stderr || err.message).trim()}`);
  }
  return Object.fromEntries(release.assets.map((a) => [a.name, String(a.digest || '').replace(/^sha256:/, '')]));
}

// Which archives to upload: those not there yet. Ones there with the same bytes
// are skipped; ones with other bytes are refused unless replace.
function planUploads(archives, assets, replace) {
  const upload = [];
  const differ = [];
  for (const [platform, { file, sum }] of Object.entries(archives)) {
    const there = assets[path.basename(file)];
    if (there === sum) continue;
    if (there !== undefined) differ.push(platform);
    upload.push(platform);
  }
  if (differ.length && !replace) {
    throw new Error(`the release already has different archives for ${differ.join(', ')}; a deployed installer may `
      + 'hold their checksums. Bump the version, or pass --replace and deploy the new checksums right away');
  }
  return upload;
}

// The source repo's web address, from origin (https or ssh).
function sourceUrl(remote) {
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(remote.trim());
  if (!m) throw new Error(`origin isn't a GitHub repo: ${remote.trim()}`);
  return `https://github.com/${m[1]}`;
}

function createArgs({ repo, tag, version, source, head }) {
  return ['release', 'create', tag, '--repo', repo, '--prerelease', '--title', `Maussian helper ${version}`,
    '--notes', `The local helper for using Maussian in a browser, built from ${source}/commit/${head}.\n\n`
      + 'Install it with: `curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh`'];
}

// The release notes name the commit the archives were built from, so it must be
// on GitHub. (The release repo is a different one; its tag sits on its own branch.)
function pushedHead() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  execFileSync('git', ['fetch', '-q', 'origin'], { cwd: ROOT });
  const remote = execFileSync('git', ['branch', '-r', '--contains', head], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (!remote) throw new Error(`HEAD (${head.slice(0, 7)}) isn't pushed; push it, so the release notes link code that's on GitHub`);
  return head;
}

function main(argv) {
  let dir = path.join(ROOT, 'dist');
  let replace = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir') dir = path.resolve(argv[++i]);
    else if (argv[i] === '--replace') replace = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const pkg = require(path.join(ROOT, 'package.json'));
  const version = pkg.version;
  const repo = `${pkg.build.publish.owner}/${pkg.build.publish.repo}`;
  const tag = `helper-v${version}`;
  const archives = findArchives(dir, version);
  const platforms = Object.keys(archives);
  if (!platforms.length) throw new Error(`no maussian-helper-${version}-*.tar.gz in ${dir}; run npm run build:helper first`);

  // The release machine's gh drifts to a pull-only account (see release-mac.js).
  try { gh(['auth', 'switch', '--user', process.env.RELEASE_GH_USER || pkg.build.publish.owner]); } catch { /* use the active one */ }

  const url = `https://github.com/${repo}/releases/download/${tag}`;
  const current = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null;
  const sums = Object.fromEntries(platforms.map((p) => [p, archives[p].sum]));
  // Checked before anything is uploaded.
  const next = validateRelease(nextManifest(current, version, url, sums));

  let assets = releaseAssets(repo, tag);
  if (assets === null) {
    const head = pushedHead();
    const source = sourceUrl(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }));
    console.log(`[release:helper] creating ${tag} on ${repo} (prerelease), built from ${head.slice(0, 7)}`);
    gh(createArgs({ repo, tag, version, source, head }), { stdio: 'inherit' });
    assets = {};
  }
  const upload = planUploads(archives, assets, replace);
  const skipped = platforms.filter((p) => !upload.includes(p));
  if (skipped.length) console.log(`[release:helper] already there, same bytes: ${skipped.join(', ')}`);
  if (upload.length) {
    const files = upload.flatMap((p) => [archives[p].file, `${archives[p].file}.sha256`]);
    console.log(`[release:helper] uploading ${upload.join(', ')} to ${repo} ${tag}`);
    // --clobber also covers a .sha256 left by an upload cut short; the archives
    // themselves were checked above.
    gh(['release', 'upload', tag, ...files, '--repo', repo, '--clobber'], { stdio: 'inherit' });
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(next, null, 2) + '\n');

  const missing = PLATFORMS.filter((p) => !next.sha256[p]);
  console.log(`[release:helper] wrote web/helper-release.json. Commit it; the installer uses it once main deploys the hosted UI.`);
  if (missing.length) console.log(`[release:helper] no archive yet for ${missing.join(', ')}; the installer says so on those.`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`release-helper: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { findArchives, nextManifest, releaseAssets, planUploads, sourceUrl, createArgs };
