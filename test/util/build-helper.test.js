require('../setup');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawnSync } = require('child_process');
const {
  parseArgs, download, listedSum, FLOOR_SH, PLATFORMS, WEB_FILES, UI_ONLY,
} = require('../../scripts/build-helper');

const ROOT = path.join(__dirname, '..', '..');

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : e.name.endsWith('.js') ? [p] : [];
  });
}

test('the archive carries every web/ file the helper loads', () => {
  const pending = ['helper.js'];
  const seen = new Set();
  while (pending.length) {
    const f = pending.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
    for (const m of src.matchAll(/require(?:\.resolve)?\('\.\/([\w-]+)'\)/g)) pending.push(`${m[1]}.js`);
  }
  for (const f of seen) assert.ok(WEB_FILES.includes(f), `web/${f} is loaded by the helper but not in WEB_FILES`);
});

test('nothing the main process loads is dropped as UI-only', () => {
  const files = [path.join(ROOT, 'main.js'), path.join(ROOT, 'lsp-manager.js'), ...jsFiles(path.join(ROOT, 'main'))];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const pkg of UI_ONLY) {
      assert.ok(!new RegExp(`require\\(['"]${pkg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(/|['"])`).test(src),
        `${path.relative(ROOT, file)} requires ${pkg}, which the archive leaves out`);
    }
  }
});

test('platform and output arguments', () => {
  assert.strictEqual(parseArgs(['--platform', 'linux-arm64']).platform, 'linux-arm64');
  assert.ok(path.isAbsolute(parseArgs(['--out', 'x']).out));
  assert.throws(() => parseArgs(['--platform', 'win32-x64']), /platform must be one of/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  assert.deepStrictEqual(PLATFORMS, ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']);
});

test('no package the archive keeps depends on one it drops as UI-only', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const dropped = (key) => UI_ONLY.some((pkg) => key === `node_modules/${pkg}` || key.startsWith(`node_modules/${pkg}/`));
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key || entry.dev || dropped(key)) continue;
    for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
      assert.ok(!UI_ONLY.includes(dep), `${key} depends on ${dep}, which the archive leaves out`);
    }
  }
});

test('the checksum list gives a file’s sum only for an exact, well-formed line', () => {
  const sum = 'a'.repeat(64);
  const text = `${'b'.repeat(64)}  node-v1-linux-x64.tar.xz\r\n${sum}  node-v1-linux-x64.tar.gz\r\nnot-a-sum  other.tar.gz\n`;
  assert.strictEqual(listedSum(text, 'node-v1-linux-x64.tar.gz'), sum);
  assert.strictEqual(listedSum(text, 'node-v1-linux-x64.tar'), null);
  assert.strictEqual(listedSum(text, 'other.tar.gz'), null);
  assert.strictEqual(listedSum('', 'x'), null);
});

// The Linux build's symbol check, run with an objdump that prints what we say.
function floorCheck(symbols, calls) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-floor-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const objdump = symbols === null ? 'exit 3' : `printf '%s\\n' ${symbols.map((x) => `'${x}'`).join(' ')}`;
    fs.writeFileSync(path.join(bin, 'objdump'), `#!/bin/sh\n${objdump}\n`, { mode: 0o755 });
    return spawnSync('sh', ['-c', `set -e\n${FLOOR_SH}\n${calls}\necho passed`], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the symbol floor fails above it, passes at it, with nothing versioned, and when objdump fails it fails', { skip: process.platform === 'win32' }, () => {
  const syms = ['0 DF *UND* GLIBC_2.2.5 memcpy', '0 DF *UND* GLIBC_2.28 fcntl64', '0 DF *UND* GLIBC_PRIVATE x'];
  let r = floorCheck(syms, 'floor GLIBC_ 2.17 glibc');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /needs glibc 2\.28, newer than 2\.17/);
  r = floorCheck(syms, 'floor GLIBC_ 2.28 glibc');
  assert.match(r.stdout, /passed/);
  r = floorCheck(syms, 'floor GLIBCXX_ 3.4.25 libstdc++'); // no libstdc++ symbols, and GLIBC_ isn't GLIBCXX_
  assert.match(r.stdout, /passed/);
  r = floorCheck(['0 DF *UND* GLIBCXX_3.4.29 x'], 'floor GLIBCXX_ 3.4.25 libstdc++');
  assert.match(r.stderr, /needs libstdc\+\+ 3\.4\.29/);
  r = floorCheck(null, 'floor GLIBC_ 2.28 glibc');
  assert.notStrictEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /passed/);
});

// A local server for download(): each path behaves as its name says.
function serve() {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') { res.writeHead(200, { 'Content-Length': 5 }); return res.end('hello'); }
    if (req.url === '/short') { res.writeHead(200, { 'Content-Length': 100 }); res.write('part'); return res.socket.destroy(); }
    if (req.url === '/chunked-cut') { res.writeHead(200); res.write('part'); return setTimeout(() => res.socket.destroy(), 20); }
    if (req.url === '/stall') { res.writeHead(200, { 'Content-Length': 100 }); return res.write('part'); }
    if (req.url.startsWith('/loop')) { res.writeHead(302, { Location: '/loop' }); return res.end(); }
    if (req.url === '/hop') { res.writeHead(302, { Location: '/ok' }); return res.end(); }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('download: lands only when complete, follows a few redirects, gives up on a stall', async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maussian-dl-'));
  const dest = path.join(dir, 'file');
  try {
    await download(`${base}/hop`, dest);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'hello');
    fs.rmSync(dest);
    for (const p of ['/short', '/chunked-cut', '/missing']) {
      await assert.rejects(download(`${base}${p}`, dest), undefined, p);
      assert.ok(!fs.existsSync(dest) && !fs.existsSync(`${dest}.part`), `${p} left a file`);
    }
    await assert.rejects(download(`${base}/loop`, dest), /too many redirects/);
    await assert.rejects(download(`${base}/stall`, dest, { idleMs: 200 }), /timed out/);
    assert.ok(!fs.existsSync(`${dest}.part`));
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
