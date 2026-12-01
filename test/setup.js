// Test-time stub for `require('electron')`.
//
// The real electron API is only available inside an Electron process; `node
// --test` runs in plain Node, so any module that does `require('electron')`
// would fail at load. We intercept the require before the modules under test
// are loaded and return a stub that covers the surface main/util/* actually
// touches: `app.getPath('userData')` for config / logging / path-gate. If
// another module starts reaching into electron, extend the stub here.
//
// Every test file that loads code from main/ must `require('./setup')` (or
// '../setup' etc.) as the FIRST require so the interception is in place
// before any module under test loads.

const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');

// Per-run userData dir. Tests should treat this as shared; individual tests
// that need isolation should mkdtemp their own subdir.
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'klaussy-test-'));

// Redirect HOME too: modules that store under the user's home (session notes)
// would otherwise litter the real one on every test run.
process.env.HOME = testUserData;
process.env.USERPROFILE = testUserData;

// A fetched vendor/ bundle would bypass the PATH stubs tests use for `klaussy`.
require('../main/util/python-tools').setBundle(null);

const fakeApp = {
  getPath(name) {
    if (name === 'userData') return testUserData;
    if (name === 'documents') return path.join(testUserData, 'Documents');
    if (name === 'downloads') return path.join(testUserData, 'Downloads');
    if (name === 'home') return os.homedir();
    return testUserData;
  },
  getVersion: () => '0.0.0-test',
  getName: () => 'Klaussy',
  setName: () => {},
  on: () => {},
  whenReady: () => Promise.resolve(),
  isPackaged: false,
  getAppPath: () => path.join(__dirname, '..'),
  dock: null,
};

// Records each registerSchemesAsPrivileged call; Electron honours only one.
const privilegedSchemeCalls = [];

// A reversible stand-in for safeStorage. Tests flip `available` or `backend`
// to exercise the refusal paths.
const fakeSafeStorage = {
  available: true,
  backend: 'gnome_libsecret',
  isEncryptionAvailable() { return this.available; },
  getSelectedStorageBackend() { return this.backend; },
  encryptString(s) { return Buffer.from('enc:' + Buffer.from(s, 'utf8').toString('base64'), 'utf8'); },
  decryptString(buf) {
    const text = buf.toString('utf8');
    if (!text.startsWith('enc:')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    return Buffer.from(text.slice(4), 'base64').toString('utf8');
  },
};

const electronStub = {
  app: fakeApp,
  ipcMain: { handle: () => {}, on: () => {} },
  BrowserWindow: class {},
  dialog: {},
  shell: { openPath: () => {}, openExternal: () => {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  nativeTheme: { shouldUseDarkColors: false, on: () => {} },
  Notification: class { on() {} show() {} close() {} },
  protocol: { registerSchemesAsPrivileged: (schemes) => privilegedSchemeCalls.push(schemes), handle: () => {} },
  session: { defaultSession: { setPermissionRequestHandler: () => {} } },
  systemPreferences: {
    getMediaAccessStatus: () => 'granted',
    askForMediaAccess: () => Promise.resolve(true),
  },
  net: { fetch: () => Promise.resolve() },
  contextBridge: { exposeInMainWorld: () => {} },
  ipcRenderer: { invoke: () => Promise.resolve(), on: () => {}, send: () => {} },
  webUtils: { getPathForFile: () => '' },
  safeStorage: fakeSafeStorage,
};

const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron') return electronStub;
  return origLoad.call(this, request, parent, ...rest);
};

module.exports = { testUserData, fakeApp, electronStub, privilegedSchemeCalls, fakeSafeStorage };
