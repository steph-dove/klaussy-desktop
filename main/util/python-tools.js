// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Runs the CLIs from the Python bundled by scripts/fetch-python-tools.js and writes launchers for agents.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Marks launchers this app wrote, so it only ever rewrites or removes its own.
const SHIM_MARK = 'Maussian bundled tool';
const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;
const SAFE_SPEC = /^[A-Za-z_][\w.]*:[A-Za-z_][\w.]*$/;

function bundleCandidates({ resourcesPath = process.resourcesPath, platform = process.platform, arch = process.arch } = {}) {
  const out = [];
  if (resourcesPath) out.push(path.join(resourcesPath, 'python-tools'));
  // `npm start` from a checkout, after `npm run python:fetch`.
  out.push(path.join(__dirname, '..', '..', 'vendor', 'python-tools', `${platform}-${arch}`));
  return out;
}

// A missing tools.json just means no bundle here; anything else is a broken one,
// and the app would silently fall back to PyPI, so it gets logged.
function readBundle(dir) {
  let info;
  try {
    info = JSON.parse(fs.readFileSync(path.join(dir, 'tools.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[python-tools] unreadable bundle in ${dir}: ${err.message}`);
    return null;
  }
  const python = path.join(dir, ...String(info.python || '').split('/'));
  if (!info.scripts || !info.versions || !fs.existsSync(python)) {
    console.warn(`[python-tools] incomplete bundle in ${dir}: needs scripts, versions and ${python}`);
    return null;
  }
  return { dir, python, stamp: info.stamp, versions: info.versions, scripts: info.scripts };
}

let cached; // undefined = not looked yet, null = no bundle
function findBundle(opts) {
  for (const dir of bundleCandidates(opts)) {
    const b = readBundle(dir);
    if (b) return b;
  }
  return null;
}

function getBundle() {
  if (cached === undefined) cached = findBundle();
  return cached;
}

function setBundle(b) { cached = b; }

// -I keeps the user's PYTHONPATH, user site-packages and the cwd off sys.path (a
// repo with its own `klaussy/` folder would otherwise shadow the real one). -B
// because the bytecode was compiled at build time and the bundle may be signed.
function pythonCode(name, spec) {
  if (!SAFE_NAME.test(name) || !SAFE_SPEC.test(spec)) throw new Error(`bad entry point ${name} = ${spec}`);
  const [mod, attr] = spec.split(':');
  const [head, ...rest] = attr.split('.');
  const call = ['_f', ...rest].join('.');
  return `import sys; sys.argv[0] = "${name}"; from ${mod} import ${head} as _f; sys.exit(${call}())`;
}

function pythonArgs(bundle, name) {
  return ['-I', '-B', '-c', pythonCode(name, bundle.scripts[name])];
}

function toolInvocation(name, bundle = getBundle()) {
  if (bundle && bundle.scripts[name]) return { file: bundle.python, args: pythonArgs(bundle, name), bundled: true };
  return { file: name, args: [], bundled: false };
}

function bundledVersion(pkg, bundle = getBundle()) {
  return (bundle && bundle.versions[pkg]) || '';
}

// Git Bash, which Claude Code runs hooks through on Windows, takes C:/ paths.
function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function shText(bundle, name, platform) {
  const py = platform === 'win32' ? bundle.python.replace(/\\/g, '/') : bundle.python;
  return `#!/bin/sh\n# ${SHIM_MARK}: the app rewrites this file each time it starts.\n`
    + `exec ${shQuote(py)} -I -B -c '${pythonCode(name, bundle.scripts[name])}' "$@"\n`;
}

function cmdText(bundle, name) {
  const code = pythonCode(name, bundle.scripts[name]).replace(/"/g, "'");
  return `@echo off\r\nrem ${SHIM_MARK}: the app rewrites this file each time it starts.\r\n`
    + `"${bundle.python}" -I -B -c "${code}" %*\r\n`;
}

// Git Bash runs the extensionless script on Windows too; the .cmd serves cmd and PowerShell.
function shimFiles(bundle, name, platform) {
  const files = [{ file: name, text: shText(bundle, name, platform) }];
  if (platform === 'win32') files.push({ file: `${name}.cmd`, text: cmdText(bundle, name) });
  return files;
}

function isOurs(file) {
  try {
    return fs.readFileSync(file, 'utf8').includes(SHIM_MARK);
  } catch {
    return false;
  }
}

// Present and not a dangling symlink, so a pipx link whose venv is gone counts as free.
function occupied(file) {
  try {
    fs.lstatSync(file);
  } catch {
    return false;
  }
  return fs.existsSync(file);
}

function writeShim(file, text) {
  try { fs.unlinkSync(file); } catch { /* wasn't there */ }
  fs.writeFileSync(file, text, { mode: 0o755 });
}

function findOnPath(name, { pathEnv, platform, skip }) {
  const exts = platform === 'win32'
    ? ['', ...(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)]
    : [''];
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of String(pathEnv || '').split(sep)) {
    if (!dir || skip.some((s) => path.resolve(s) === path.resolve(dir))) continue;
    for (const ext of exts) {
      const f = path.join(dir, name + ext);
      if (occupied(f) && !isOurs(f)) return f;
    }
  }
  return null;
}

// ~/.local/bin only gets a launcher where nothing else provides the command, so a user's own install wins outside the app.
function installShims({
  bundle = getBundle(),
  home = os.homedir(),
  platform = process.platform,
  pathEnv = process.env.PATH,
} = {}) {
  const result = { app: [], local: [], skipped: [] };
  if (!bundle) return result;
  const names = Object.keys(bundle.scripts).filter((n) => SAFE_NAME.test(n) && SAFE_SPEC.test(bundle.scripts[n]));
  const appBin = path.join(home, '.klaussy', 'bin');
  const localBin = path.join(home, '.local', 'bin');
  fs.mkdirSync(appBin, { recursive: true });

  const keep = new Set();
  for (const name of names) {
    for (const { file, text } of shimFiles(bundle, name, platform)) {
      keep.add(file);
      writeShim(path.join(appBin, file), text);
    }
    result.app.push(name);
  }
  for (const f of fs.readdirSync(appBin)) {
    const p = path.join(appBin, f);
    if (!keep.has(f) && isOurs(p)) fs.rmSync(p, { force: true });
  }

  for (const name of names) {
    const files = shimFiles(bundle, name, platform);
    const elsewhere = findOnPath(name, { pathEnv, platform, skip: [appBin, localBin] });
    const blocked = files.some(({ file }) => {
      const p = path.join(localBin, file);
      return occupied(p) && !isOurs(p);
    });
    if (elsewhere || blocked) {
      // Theirs wins outside the app, so a launcher of ours there would only shadow it.
      for (const { file } of files) {
        const p = path.join(localBin, file);
        if (isOurs(p)) fs.rmSync(p, { force: true });
      }
      result.skipped.push(name);
      continue;
    }
    fs.mkdirSync(localBin, { recursive: true });
    for (const { file, text } of files) writeShim(path.join(localBin, file), text);
    result.local.push(name);
  }
  return result;
}

// AppImage, portable and translocated runs vanish on quit, but launchers in ~/.local/bin must outlive the app.
function isEphemeral(dir, env = process.env) {
  return Boolean(env.APPIMAGE || env.PORTABLE_EXECUTABLE_DIR || /[\\/]AppTranslocation[\\/]/.test(dir));
}

const STALE_COPY_MS = 7 * 24 * 60 * 60 * 1000;

async function stableCopy(bundle, home) {
  const root = path.join(home, '.klaussy', 'python-tools');
  const dest = path.join(root, bundle.stamp);
  if (!readBundle(dest)) {
    const tmp = `${dest}.tmp-${process.pid}`;
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await fs.promises.cp(bundle.dir, tmp, { recursive: true, verbatimSymlinks: true });
    await fs.promises.rm(dest, { recursive: true, force: true });
    await fs.promises.rename(tmp, dest);
  }
  // Marks this copy as in use. Another version still running keeps its copy, and a
  // concurrent instance's .tmp- copy is left alone; both only go once they're stale.
  const now = new Date();
  await fs.promises.utimes(dest, now, now);
  for (const e of fs.readdirSync(root)) {
    if (e === bundle.stamp) continue;
    const p = path.join(root, e);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > STALE_COPY_MS) await fs.promises.rm(p, { recursive: true, force: true });
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`[python-tools] couldn't remove old copy ${p}: ${err.message}`);
    }
  }
  return readBundle(dest);
}

let lastPrepare = Promise.resolve();
let prepareError = null;

function prepareBundle(opts) {
  lastPrepare = doPrepare(opts);
  return lastPrepare;
}

// Agents' hooks fail without the launchers, so the app surfaces this rather than only logging it.
async function launcherError() {
  await lastPrepare;
  return prepareError;
}

async function doPrepare({ home = os.homedir(), env = process.env, log = console.log } = {}) {
  prepareError = null;
  try {
    let bundle = getBundle();
    if (!bundle) return null;
    if (bundle.stamp && isEphemeral(bundle.dir, env)) {
      const copy = await stableCopy(bundle, home);
      // Launchers into the mount still work while the app runs, so write them and say so.
      if (copy) setBundle(bundle = copy);
      else prepareError = 'the copy in ~/.klaussy/python-tools is unreadable, so launchers stop working once Maussian quits';
    }
    const r = installShims({ bundle, home });
    log(`[python-tools] launchers in ~/.klaussy/bin: ${r.app.join(', ')}`
      + (r.local.length ? `; in ~/.local/bin: ${r.local.join(', ')}` : '')
      + (r.skipped.length ? `; left the user's own: ${r.skipped.join(', ')}` : ''));
    return bundle;
  } catch (err) {
    prepareError = (err && err.message) || String(err);
    console.warn('[python-tools] preparing the bundled tools failed:', prepareError);
    return getBundle();
  }
}

module.exports = {
  getBundle,
  setBundle,
  findBundle,
  readBundle,
  toolInvocation,
  bundledVersion,
  installShims,
  isEphemeral,
  prepareBundle,
  launcherError,
  pythonCode,
  SHIM_MARK,
};
