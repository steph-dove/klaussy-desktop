// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// The helper release the installer installs: web/helper-release.json, written by
// scripts/release-helper.js and read by scripts/build-web-ui.js, which puts it
// into web/install.sh. Both check it the same way here.

const fs = require('fs');
const path = require('path');
const { PLATFORMS } = require('./build-helper');

const FILE = path.join(__dirname, '..', 'web', 'helper-release.json');

// Every value goes into the installer inside single quotes, so each is checked
// against a shape that can't hold one.
function validateRelease(release) {
  if (!release || typeof release !== 'object') throw new Error('the helper release isn’t an object');
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(release.version || '')) throw new Error(`bad helper version ${release.version}`);
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/[\w.-]+$/.test(release.url || '')) {
    throw new Error(`the helper's download url must be a GitHub release: ${release.url}`);
  }
  const sums = Object.entries(release.sha256 || {});
  if (!sums.length) throw new Error('the helper release lists no archives');
  for (const [platform, sum] of sums) {
    if (!PLATFORMS.includes(platform)) throw new Error(`unknown helper platform ${platform}`);
    if (!/^[0-9a-f]{64}$/.test(sum)) throw new Error(`bad sha256 for ${platform}`);
  }
  return release;
}

function readRelease(file = FILE) {
  let release;
  try {
    release = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`can't read ${path.basename(file)}: ${err.message}`);
  }
  if (!release.version) {
    throw new Error(`${path.basename(file)} has no helper release, so the installer would have nothing to install. `
      + 'Build the archives and run npm run release:helper first');
  }
  return validateRelease(release);
}

function renderInstaller(template, release) {
  if (!template.includes('\n# @@RELEASE@@\n')) throw new Error('web/install.sh has no @@RELEASE@@ line');
  validateRelease(release);
  const block = [
    `VERSION='${release.version}'`,
    `BASE='${release.url}'`,
    `SUMS='${Object.entries(release.sha256).map(([p, s]) => `${p} ${s}`).join('\n')}'`,
  ].join('\n');
  return template.replace('\n# @@RELEASE@@\n', `\n${block}\n`);
}

module.exports = { FILE, validateRelease, readRelease, renderInstaller };
