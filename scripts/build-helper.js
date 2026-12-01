#!/usr/bin/env node
// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Builds the standalone helper: what web/install.sh installs for someone who
// doesn't have the desktop app. The UI is hosted (desktop.maussian.ai/desktop/), so
// this is only the main process, its production dependencies and the official
// Node runtime, plus the `maussian` launcher (web/launcher/maussian).
//
//   node scripts/build-helper.js [--platform darwin-arm64] [--out dist]
//
// Platforms: darwin-arm64, darwin-x64, linux-x64, linux-arm64. node-pty ships
// prebuilt binaries for macOS; Linux has none, so it's compiled in Docker on
// AlmaLinux 8 (glibc 2.28, the oldest the official Node runs on), with the
// Node being shipped, and refused if it needs a newer glibc or libstdc++.
// Writes <out>/maussian-helper-<version>-<platform>.tar.gz and a .sha256 beside it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const { pipeline } = require('stream/promises');

const ROOT = path.join(__dirname, '..');
const NODE_VERSION = '24.16.0';
const GLIBC_FLOOR = '2.28';
const LINUX_BUILD_IMAGE = 'almalinux:8.10';
// What AlmaLinux 8's own libstdc++ (gcc 8) provides; a pty.node needing more
// fails on RHEL 8 and Ubuntu 18.04 even with the right glibc.
const GLIBCXX_FLOOR = '3.4.25';
const CXXABI_FLOOR = '1.3.11';
const DOWNLOAD_IDLE_MS = 30000;
const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'];

// The main process and the helper; nothing the hosted UI serves.
const APP_FILES = ['main.js', 'main', 'lsp-manager.js', 'package.json'];
const WEB_FILES = ['helper.js', 'electron-shim.js', 'guards.js', 'sessions.js', 'window-policy.js', 'pages.js'];
// Only the renderer loads these.
const UI_ONLY = [
  'monaco-editor', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-web-links',
  '@xterm/addon-webgl', '@xterm/addon-unicode11', 'highlight.js', 'dompurify', 'markdown-it',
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

// The response for url, following redirects; a connection idle for idleMs,
// while connecting or mid-body, fails it. http: is only for the tests.
function get(url, { redirects = 5, idleMs = DOWNLOAD_IDLE_MS } = {}) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('http:') ? http : https;
    const req = client.get(url, { timeout: idleMs }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!redirects) return reject(new Error(`${url}: too many redirects`));
        return get(new URL(res.headers.location, url).href, { redirects: redirects - 1, idleMs }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${url}: HTTP ${res.statusCode}`)); }
      resolve(res);
    });
    req.on('timeout', () => { req.timedOut = true; req.destroy(new Error(`${url}: timed out`)); });
    req.on('error', reject);
  });
}

// Lands at dest only once complete; anything else rejects and leaves no file.
async function download(url, dest, opts) {
  const res = await get(url, opts);
  const tmp = `${dest}.part`;
  try {
    await pipeline(res, fs.createWriteStream(tmp));
    const expected = Number(res.headers['content-length']);
    if (!res.complete || (expected && fs.statSync(tmp).size !== expected)) throw new Error(`${url}: incomplete download`);
    fs.renameSync(tmp, dest);
    return dest;
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    // Mid-body, the response only reports "aborted"; say why.
    throw res.req && res.req.timedOut ? new Error(`${url}: timed out`) : err;
  }
}

// The official runtime, checked against nodejs.org's SHASUMS256.txt.
// The SHA-256 a SHASUMS256.txt gives for file, or null.
function listedSum(text, file) {
  for (const line of text.split(/\r?\n/)) {
    const [sum, name] = line.trim().split(/\s+/);
    if (name === file && /^[0-9a-f]{64}$/.test(sum)) return sum;
  }
  return null;
}

// Shell for the Linux build container: `floor <symbol prefix> <oldest allowed>
// <what>` fails if pty.node needs a newer version. objdump failing fails it too.
const FLOOR_SH = [
  'objdump -T node_modules/node-pty/build/Release/pty.node > /tmp/pty-symbols',
  'floor() {',
  '  need=$(grep -o "$1[0-9][0-9.]*" /tmp/pty-symbols | sed "s/^$1//" | sort -uV | tail -1)',
  '  [ -z "$need" ] && return 0',
  `  [ "$(printf '%s\\n%s\\n' "$need" "$2" | sort -V | tail -1)" = "$2" ] && return 0`,
  '  echo "pty.node needs $3 $need, newer than $2" >&2; exit 1',
  '}',
].join('\n');

async function fetchNode(platform, cacheDir) {
  const name = `node-v${NODE_VERSION}-${platform}.tar.gz`;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}/`;
  fs.mkdirSync(cacheDir, { recursive: true });
  const sums = path.join(cacheDir, `SHASUMS256-${NODE_VERSION}.txt`);
  const listed = () => (fs.existsSync(sums) ? listedSum(fs.readFileSync(sums, 'utf8'), name) : null);
  // A cached list without this file (cut short, say) is fetched again.
  if (!listed()) await download(base + 'SHASUMS256.txt', sums);
  const expected = listed();
  if (!expected) throw new Error(`nodejs.org lists no ${name}`);
  const archive = path.join(cacheDir, name);
  if (!fs.existsSync(archive) || sha256(archive) !== expected) await download(base + name, archive);
  if (sha256(archive) !== expected) throw new Error(`${name} doesn't match nodejs.org's checksum`);
  return { archive, top: name.replace(/\.tar\.gz$/, '') };
}

function copyApp(appDir) {
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(appDir, f), { recursive: true });
  fs.mkdirSync(path.join(appDir, 'web'));
  for (const f of WEB_FILES) fs.copyFileSync(path.join(ROOT, 'web', f), path.join(appDir, 'web', f));
  fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(appDir, 'package-lock.json'));
}

function installDeps(appDir, platform, node) {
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
  if (osName === 'linux') compileLinuxPty(appDir, cpu, node);
}

// Runs as root to install the compiler, then gives the tree back to whoever ran
// the build, so nothing in it is left owned by root.
function compileLinuxPty(appDir, cpu, node) {
  const nodeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-node-'));
  try {
    if (typeof process.getuid !== 'function') {
      throw new Error('Linux archives are built on macOS or Linux (the tree is handed back by uid)');
    }
    execFileSync('tar', ['-xzf', node.archive, '-C', nodeDir, '--strip-components=1']);
    const owner = `${process.getuid()}:${process.getgid()}`;
    const script = [
      'set -e',
      // node-gyp needs Python 3.8 or newer; the distro's python3 is 3.6.
      'dnf install -y -q python3.11 make binutils gcc-toolset-12-gcc-c++ >/dev/null',
      '. /opt/rh/gcc-toolset-12/enable',
      'export PATH=/node/bin:$PATH npm_config_python=/usr/bin/python3.11',
      'status=0',
      'npm rebuild node-pty || status=$?',
      `chown -R ${owner} /app`,
      'test $status -eq 0',
      FLOOR_SH,
      `floor GLIBC_ ${GLIBC_FLOOR} glibc`,
      `floor GLIBCXX_ ${GLIBCXX_FLOOR} libstdc++`,
      `floor CXXABI_ ${CXXABI_FLOOR} "the C++ ABI"`,
    ].join('\n');
    execFileSync('docker', ['run', '--rm', '--platform', cpu === 'x64' ? 'linux/amd64' : 'linux/arm64',
      '-v', `${appDir}:/app`, '-v', `${nodeDir}:/node:ro`, '-w', '/app', LINUX_BUILD_IMAGE, 'sh', '-c', script],
    { stdio: 'inherit' });
  } finally {
    fs.rmSync(nodeDir, { recursive: true, force: true });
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
    const node = await fetchNode(platform, path.join(out, '.cache'));
    copyApp(appDir);
    installDeps(appDir, platform, node);
    trimPackageJson(appDir);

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

module.exports = {
  build, parseArgs, download, listedSum, FLOOR_SH, PLATFORMS, NODE_VERSION, WEB_FILES, UI_ONLY,
};
