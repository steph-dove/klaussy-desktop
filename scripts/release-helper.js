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
// An archive already on the release isn't replaced: a deployed installer may
// hold its checksum. --replace does it anyway (then deploy the new checksums
// promptly); a new version is the better fix.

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

// The release's asset names, or null when there's no such release. Any other
// failure (network, auth, a wrong repo) is thrown, not taken for "missing".
function releaseAssets(repo, tag, run = gh) {
  try {
    return JSON.parse(run(['release', 'view', tag, '--repo', repo, '--json', 'assets'])).assets.map((a) => a.name);
  } catch (err) {
    if (/release not found/i.test(String(err.stderr || err.message))) return null;
    throw new Error(`couldn't read ${repo} ${tag}: ${String(err.stderr || err.message).trim()}`);
  }
}

// The release is tagged at HEAD, so HEAD must be on GitHub already.
function pushedHead() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  execFileSync('git', ['fetch', '-q', 'origin'], { cwd: ROOT });
  const remote = execFileSync('git', ['branch', '-r', '--contains', head], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (!remote) throw new Error(`HEAD (${head.slice(0, 7)}) isn't pushed; push it, so the release tags code that's on GitHub`);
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

  const assets = releaseAssets(repo, tag);
  if (assets === null) {
    const head = pushedHead();
    console.log(`[release:helper] creating ${tag} on ${repo} (prerelease) at ${head.slice(0, 7)}`);
    gh(['release', 'create', tag, '--repo', repo, '--target', head, '--prerelease', '--title', `Maussian helper ${version}`,
      '--notes', 'The local helper for using Maussian in a browser. Install it with: curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh'],
    { stdio: 'inherit' });
  } else {
    const there = platforms.filter((p) => assets.includes(path.basename(archives[p].file)));
    if (there.length && !replace) {
      throw new Error(`${tag} already has ${there.join(', ')}; a deployed installer may hold those checksums. `
        + 'Bump the version, or pass --replace and deploy the new checksums right away');
    }
  }
  const files = platforms.flatMap((p) => [archives[p].file, `${archives[p].file}.sha256`]);
  console.log(`[release:helper] uploading ${platforms.join(', ')} to ${repo} ${tag}`);
  gh(['release', 'upload', tag, ...files, '--repo', repo, ...(replace ? ['--clobber'] : [])], { stdio: 'inherit' });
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

module.exports = { findArchives, nextManifest, releaseAssets };
