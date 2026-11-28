// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Which CLIs are on disk, found by looking in PATH's folders (and where
// installers put them) without running anything. The Setup Check polls this
// while an install runs in a terminal, and runs the full check-dependencies,
// which spawns a probe per tool, only when the answer changes.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Where the installers land, whether or not this process's PATH has them yet.
function extraDirs(platform, home) {
  if (platform === 'win32') return [];
  return ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin')];
}

function onDisk(name, dirs, exts) {
  if (!name) return false;
  if (/[/\\]/.test(name)) return fs.existsSync(name);
  return dirs.some((d) => exts.some((x) => {
    try { return fs.statSync(path.join(d, name + x)).isFile(); } catch { return false; }
  }));
}

// On a Mac /usr/bin/git is a stub that asks for the Command Line Tools, so
// only their git (or Xcode's) counts.
function macGit() {
  return fs.existsSync('/Library/Developer/CommandLineTools/usr/bin/git')
    || fs.existsSync('/Applications/Xcode.app/Contents/Developer/usr/bin/git');
}

// agents: { id: binary name or path }. Returns { git, gh, glab, ollama, agents: { id: bool } }.
function quickDeps(agents, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = [...String(env.PATH || '').split(sep).filter(Boolean), ...extraDirs(platform, home)];
  const exts = platform === 'win32' ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT').toLowerCase().split(';')] : [''];
  const has = (name) => onDisk(name, dirs, exts);
  const out = {
    git: platform === 'darwin' ? macGit() : has('git'),
    gh: has('gh'),
    glab: has('glab'),
    ollama: has('ollama'),
    agents: {},
  };
  for (const [id, bin] of Object.entries(agents || {})) out.agents[id] = has(bin);
  return out;
}

module.exports = { quickDeps };
