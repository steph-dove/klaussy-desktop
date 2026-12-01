// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Builds the bundled Python with mauss and maussian-repo-conventions preinstalled, so users never need PyPI.
// pip runs under the target interpreter so markers and wheel tags match it; an x64 mac build on Apple silicon needs Rosetta.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { download, sha256File } = require('./fetch-voice-model');

const TOOLS_DIR = path.join(__dirname, 'python-tools');
const MANIFEST_PATH = path.join(TOOLS_DIR, 'manifest.json');
const LOCK_PATH = path.join(TOOLS_DIR, 'requirements.txt');
const DEFAULT_DEST_ROOT = path.join(__dirname, '..', 'vendor', 'python-tools');
const RETRY_DELAYS_MS = [2000, 8000];

// electron-builder's Arch enum.
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' };

// Nothing the CLIs import, and together a good share of the runtime's size.
const PRUNE_STDLIB = ['ensurepip', 'idlelib', 'tkinter', 'turtledemo', 'test', 'lib2to3', 'pydoc_data'];

function targetKey(platform, arch) {
  return `${platform}-${arch}`;
}

// Covers this script too, so a change to how the bundle is built rebuilds it.
function bundleStamp(manifestText, lockText, scriptText = fs.readFileSync(__filename, 'utf8')) {
  return crypto.createHash('sha256').update(manifestText).update('\0').update(lockText)
    .update('\0').update(scriptText).digest('hex').slice(0, 16);
}

function pythonRel(platform) {
  return platform === 'win32' ? 'python/python.exe' : 'python/bin/python3';
}

function sitePackagesDir(root, platform, pythonVersion) {
  const [major, minor] = pythonVersion.split('.');
  return platform === 'win32'
    ? path.join(root, 'python', 'Lib', 'site-packages')
    : path.join(root, 'python', 'lib', `python${major}.${minor}`, 'site-packages');
}

function stdlibDir(root, platform, pythonVersion) {
  return path.dirname(sitePackagesDir(root, platform, pythonVersion));
}

// The [console_scripts] section of an entry_points.txt, as { name: 'module:func' }.
function parseConsoleScripts(text) {
  const out = {};
  let inSection = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[')) { inSection = line === '[console_scripts]'; continue; }
    if (!inSection) continue;
    const m = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*([A-Za-z0-9_.]+:[A-Za-z0-9_.]+)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function readInstalled(sitePackages, packages) {
  const entries = fs.readdirSync(sitePackages);
  const versions = {};
  const scripts = {};
  for (const pkg of packages) {
    const norm = pkg.toLowerCase().replace(/[-_.]+/g, '_');
    const dir = entries.find((e) => e.endsWith('.dist-info') && e.toLowerCase().startsWith(norm + '-'));
    if (!dir) throw new Error(`python tools: ${pkg} is not installed in ${sitePackages}`);
    versions[pkg] = dir.slice(norm.length + 1, -'.dist-info'.length);
    const ep = path.join(sitePackages, dir, 'entry_points.txt');
    if (fs.existsSync(ep)) Object.assign(scripts, parseConsoleScripts(fs.readFileSync(ep, 'utf8')));
  }
  return { versions, scripts };
}

// A module missing an optional dependency can exit 0 during import, so success is the printed marker.
function importsCleanly(py, mod) {
  try {
    const out = execFileSync(py, ['-I', '-B', '-c', `import ${mod}; print("imported-ok")`], { stdio: ['ignore', 'pipe', 'ignore'] });
    return String(out).includes('imported-ok');
  } catch {
    return false;
  }
}

// Keeps the verified tarball so a lock change doesn't refetch the runtime.
async function fetchRuntime({ target, destRoot, fetchImpl, delays, sleep, log }) {
  const name = decodeURIComponent(target.url.split('/').pop());
  const dir = path.join(destRoot, 'downloads');
  const file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file) && await sha256File(file) === target.sha256) return file;
  const part = file + '.part';
  log(`[python-tools] fetching ${name}`);
  try {
    await download(target.url, part, fetchImpl, delays, sleep);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw new Error(`python tools: ${name} download failed (${err.message})`);
  }
  const actual = await sha256File(part);
  if (actual !== target.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`python tools: ${name} sha256 mismatch (got ${actual})`);
  }
  fs.renameSync(part, file);
  return file;
}

function removeDirsNamed(root, name) {
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (!e.isDirectory() || e.isSymbolicLink()) continue;
    if (e.name === name) fs.rmSync(p, { recursive: true, force: true });
    else removeDirsNamed(p, name);
  }
}

function rmMatching(dir, re) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir)) {
    if (re.test(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
  }
}

function prune(root, platform, pythonVersion) {
  const py = path.join(root, 'python');
  const stdlib = stdlibDir(root, platform, pythonVersion);
  for (const mod of PRUNE_STDLIB) fs.rmSync(path.join(stdlib, mod), { recursive: true, force: true });
  for (const dir of ['include', 'share', 'tcl']) fs.rmSync(path.join(py, dir), { recursive: true, force: true });
  // pip did its job at build time. Leaving it would invite installs into a signed bundle.
  rmMatching(sitePackagesDir(root, platform, pythonVersion), /^pip(-.*\.dist-info)?$/);
  if (platform === 'win32') {
    // Console-script .exe files pip wrote point at this build machine's path.
    fs.rmSync(path.join(py, 'Scripts'), { recursive: true, force: true });
    rmMatching(path.join(py, 'DLLs'), /^(_tkinter\.pyd|tcl.*\.dll|tk.*\.dll)$/i);
  } else {
    // The interpreter is statically linked, so libpython is only for embedders.
    rmMatching(path.join(py, 'bin'), /^(?!python3?(\.\d+)?$)/);
    rmMatching(path.join(py, 'lib'), /^(libpython.*|libtcl.*|libtk.*|tcl\d.*|tk\d.*|itcl.*|thread\d.*|pkgconfig)$/);
    rmMatching(path.join(stdlib, 'lib-dynload'), /^_tkinter\./);
  }
  removeDirsNamed(py, '__pycache__');
}

async function buildBundle({
  platform = process.platform,
  arch = process.arch,
  destRoot = DEFAULT_DEST_ROOT,
  fetchImpl = fetch,
  log = console.log,
  run = (file, args) => execFileSync(file, args, { stdio: 'inherit', env: { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1' } }),
  probe = importsCleanly,
  delays = RETRY_DELAYS_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const manifestText = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const lockText = fs.readFileSync(LOCK_PATH, 'utf8');
  const manifest = JSON.parse(manifestText);
  const key = targetKey(platform, arch);
  const target = manifest.python.targets[key];
  if (!target) throw new Error(`python tools: no runtime pinned for ${key}`);
  const stamp = bundleStamp(manifestText, lockText);
  const dest = path.join(destRoot, key);
  const infoPath = path.join(dest, 'tools.json');
  try {
    if (JSON.parse(fs.readFileSync(infoPath, 'utf8')).stamp === stamp) return dest;
  } catch { /* missing or unreadable, so build it */ }

  const tarball = await fetchRuntime({ target, destRoot, fetchImpl, delays, sleep, log });
  const tmp = dest + '.tmp';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  // Windows' own bsdtar: Git's GNU tar, often first on a runner's PATH, reads C:\ as a remote host.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  run(tar, ['-xzf', tarball, '-C', tmp]);

  const py = path.join(tmp, ...pythonRel(platform).split('/'));
  const version = manifest.python.version;
  // pip refuses an "externally managed" interpreter. This one is ours to manage.
  fs.rmSync(path.join(stdlibDir(tmp, platform, version), 'EXTERNALLY-MANAGED'), { force: true });
  if (!probe(py, 'pip')) run(py, ['-I', '-m', 'ensurepip']);
  log(`[python-tools] installing packages for ${key}`);
  try {
    run(py, ['-I', '-m', 'pip', 'install', '--require-hashes', '--only-binary=:all:',
      '--no-warn-script-location', '--no-input', '-r', LOCK_PATH]);
  } catch (err) {
    const hint = platform === 'darwin' && arch !== process.arch
      ? ' Building the other mac arch runs its Python under Rosetta: softwareupdate --install-rosetta'
      : '';
    throw new Error(`python tools: pip install for ${key} failed (${err.message}).${hint}`);
  }
  const { versions, scripts } = readInstalled(sitePackagesDir(tmp, platform, version), manifest.packages);
  prune(tmp, platform, version);
  // The app runs with -B so a signed bundle is never written to; unchecked-hash survives installers resetting mtimes.
  try {
    run(py, ['-I', '-m', 'compileall', '-q', '-j', '0', '--invalidation-mode', 'unchecked-hash', path.join(tmp, 'python')]);
  } catch (err) {
    log(`[python-tools] compileall reported errors for ${key}, continuing (${err.message})`);
  }
  // Catches a wheel built for the wrong arch or Python before it ships.
  run(py, ['-I', '-B', '-c', 'import klaussy.cli, klaussy._hooklauncher, conventions.cli, pydantic_core, yaml']);
  // A launcher for a command that can't run (klaussy-mcp lacks its extra) would shadow a user's working copy.
  const working = {};
  for (const [name, spec] of Object.entries(scripts)) {
    if (probe(py, spec.split(':')[0])) working[name] = spec;
    else log(`[python-tools] ${name} can't run from the bundle, so it gets no launcher`);
  }

  fs.writeFileSync(path.join(tmp, 'tools.json'), JSON.stringify({
    stamp,
    python: pythonRel(platform),
    pythonVersion: version,
    versions,
    scripts: working,
  }, null, 2) + '\n');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  log(`[python-tools] ${key} ready: ${Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return dest;
}

module.exports = async function beforePack(context) {
  // extraResources' ${platform} is the host's, so a cross-build would silently ship without the bundle.
  if (context.electronPlatformName !== process.platform) {
    throw new Error(`python tools: build ${context.electronPlatformName} on ${context.electronPlatformName}, not on ${process.platform}`);
  }
  const arch = ARCH_NAMES[context.arch];
  await buildBundle({ platform: context.electronPlatformName, arch });
};
module.exports.buildBundle = buildBundle;
module.exports.bundleStamp = bundleStamp;
module.exports.parseConsoleScripts = parseConsoleScripts;
module.exports.readInstalled = readInstalled;
module.exports.targetKey = targetKey;
module.exports.ARCH_NAMES = ARCH_NAMES;

if (require.main === module) {
  const [platform = process.platform, arch = process.arch] = process.argv.slice(2);
  buildBundle({ platform, arch }).then(
    (dest) => console.log(`[python-tools] ready in ${dest}`),
    (err) => { console.error(err.message); process.exit(1); },
  );
}
