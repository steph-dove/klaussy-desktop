require('../setup');
const test = require('node:test');
const assert = require('node:assert/strict');

const pythonTools = require('../../main/util/python-tools');
const repoIntel = require('../../main/state/repo-intel');

// With the tools bundled, nothing may install, upgrade or uninstall from PyPI:
// a network that blocks PyPI is the reason the bundle exists.
test('bundled tools skip every PyPI step and report the bundled version', async () => {
  pythonTools.setBundle({
    dir: '/b',
    python: '/b/python/bin/python3',
    stamp: 's',
    versions: { mauss: '0.47.0', 'maussian-repo-conventions': '1.10.0' },
    scripts: { klaussy: 'klaussy.cli:main', conventions: 'conventions.cli:main' },
  });
  const origFetch = global.fetch;
  global.fetch = () => { throw new Error('no PyPI calls'); };
  try {
    assert.equal(await repoIntel.ensureReviewTools(), true);
    await repoIntel.upgradeReviewToolsIfDue();
    await repoIntel.warnIfKlaussyOutdated();
    assert.deepEqual(await repoIntel.upgradeReviewToolsNow(), { version: 'mauss 0.47.0', min: 'mauss 0.47.0', ok: true });
  } finally {
    global.fetch = origFetch;
    pythonTools.setBundle(null);
  }
});
