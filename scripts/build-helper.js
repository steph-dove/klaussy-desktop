#!/usr/bin/env node
// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Builds the standalone helper: what web/install.sh installs for someone who
// doesn't have the desktop app. The UI is hosted (app.maussian.ai/desktop/), so
// this is only the main process, its production dependencies and the official
// Node runtime, plus the `maussian` launcher (web/launcher/maussian).
//
//   node scripts/build-helper.js [--platform darwin-arm64] [--out dist]
//
// Platforms: darwin-arm64, darwin-x64, linux-x64, linux-arm64. node-pty ships
// prebuilt binaries for macOS; Linux has none, so it's compiled in Docker.
// Writes <out>/maussian-helper-<version>-<platform>.tar.gz and a .sha256 beside it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const NODE_VERSION = '24.16.0';
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'];

// The main process and the helper; nothing the hosted UI serves.
const APP_FILES = ['main.js', 'main', 'lsp-manager.js', 'package.json'];
const WEB_FILES = ['helper.js', 'electron-shim.js', 'guards.js', 'sessions.js', 'window-policy.js', 'pages.js'];
// Only the renderer loads these.
const UI_ONLY = [
  'monaco-editor', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-web-links',
  '@xterm/addon-webgl', 'highlight.js', 'dompurify', 'markdown-it',
];

function parseArgs(argv) {
  const opts = { platform: `${process.platform}-${process.arch}`, out: path.join(ROOT, 'dist') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--platform') opts.platform = argv[++i];
    else if (argv[i] === '--out') opts.out = path.resolve(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!PLATFORMS.includes(opts.platform)) throw new Error(`platform must be one of ${PLATFORMS.join(', ')}`);
  return opts;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(res.headers.location, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${url}: HTTP ${res.statusCode}`)); }
      const tmp = `${dest}.part`;
      res.pipe(fs.createWriteStream(tmp)).on('finish', () => { fs.renameSync(tmp, dest); resolve(dest); }).on('error', reject);
    }).on('error', reject);
  });
}

// The official runtime, checked against nodejs.org's SHASUMS256.txt.
async function fetchNode(platform, cacheDir) {
  const name = `node-v${NODE_VERSION}-${platform}.tar.gz`;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}/`;
  fs.mkdirSync(cacheDir, { recursive: true });
  const sums = path.join(cacheDir, `SHASUMS256-${NODE_VERSION}.txt`);
  if (!fs.existsSync(sums)) await download(base + 'SHASUMS256.txt', sums);
  const line = fs.readFileSync(sums, 'utf8').split('\n').find((l) => l.endsWith(`  ${name}`));
  if (!line) throw new Error(`nodejs.org lists no ${name}`);
  const archive = path.join(cacheDir, name);
  if (!fs.existsSync(archive) || sha256(archive) !== line.split(' ')[0]) await download(base + name, archive);
  if (sha256(archive) !== line.split(' ')[0]) throw new Error(`${name} doesn't match nodejs.org's checksum`);
  return { archive, top: name.replace(/\.tar\.gz$/, '') };
}

function copyApp(appDir) {
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(appDir, f), { recursive: true });
  fs.mkdirSync(path.join(appDir, 'web'));
  for (const f of WEB_FILES) fs.copyFileSync(path.join(ROOT, 'web', f), path.join(appDir, 'web', f));
  fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(appDir, 'package-lock.json'));
}

function installDeps(appDir, platform) {
  const [osName, cpu] = platform.split('-');
  execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', `--os=${osName}`, `--cpu=${cpu}`, '--no-audit', '--no-fund'],
    { cwd: appDir, stdio: 'inherit' });
  for (const pkg of UI_ONLY) fs.rmSync(path.join(appDir, 'node_modules', pkg), { recursive: true, force: true });
  const pty = path.join(appDir, 'node_modules', 'node-pty');
  // Other platforms' prebuilt binaries are dead weight.
  const prebuilds = path.join(pty, 'prebuilds');
  if (fs.existsSync(prebuilds)) {
    for (const d of fs.readdirSync(prebuilds)) if (d !== platform) fs.rmSync(path.join(prebuilds, d), { recursive: true });
  }
  // node-pty's postinstall makes spawn-helper executable; --ignore-scripts skipped it, and
  // without it every pty fails with "posix_spawnp failed".
  for (const dir of [path.join(prebuilds, platform), path.join(pty, 'build', 'Release')]) {
    const helper = path.join(dir, 'spawn-helper');
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
  }
  if (osName === 'linux') {
    const dockerPlatform = cpu === 'x64' ? 'linux/amd64' : 'linux/arm64';
    execFileSync('docker', ['run', '--rm', '--platform', dockerPlatform, '-v', `${appDir}:/app`, '-w', '/app',
      `node:${NODE_VERSION}-bookworm`, 'npm', 'rebuild', 'node-pty'], { stdio: 'inherit' });
  }
}

// What's left of package.json: enough for main/ to read its name and version.
function trimPackageJson(appDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
  const keep = { name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main };
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(keep, null, 2) + '\n');
  fs.rmSync(path.join(appDir, 'package-lock.json'));
}

async function build({ platform, out }) {
  const version = require(path.join(ROOT, 'package.json')).version;
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-helper-'));
  const top = path.join(stage, 'maussian');
  try {
    const appDir = path.join(top, 'app');
    fs.mkdirSync(appDir, { recursive: true });
    copyApp(appDir);
    installDeps(appDir, platform);
    trimPackageJson(appDir);

    const node = await fetchNode(platform, path.join(out, '.cache'));
    fs.mkdirSync(path.join(top, 'node'));
    execFileSync('tar', ['-xzf', node.archive, '-C', path.join(top, 'node'), '--strip-components=1',
      `${node.top}/bin/node`, `${node.top}/LICENSE`]);

    fs.mkdirSync(path.join(top, 'bin'));
    fs.copyFileSync(path.join(ROOT, 'web', 'launcher', 'maussian'), path.join(top, 'bin', 'maussian'));
    fs.chmodSync(path.join(top, 'bin', 'maussian'), 0o755);
    fs.writeFileSync(path.join(top, 'VERSION'), `${version}\n`);

    fs.mkdirSync(out, { recursive: true });
    const name = `maussian-helper-${version}-${platform}.tar.gz`;
    const file = path.join(out, name);
    execFileSync('tar', ['-czf', file, '-C', stage, 'maussian']);
    fs.writeFileSync(`${file}.sha256`, `${sha256(file)}  ${name}\n`);
    return file;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  build(parseArgs(process.argv.slice(2))).then((file) => {
    console.log(`Built ${file} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
  }, (err) => {
    console.error(`build-helper: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { build, parseArgs, PLATFORMS, NODE_VERSION, WEB_FILES, UI_ONLY };
