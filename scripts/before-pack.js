// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// electron-builder's beforePack hook: no installer is built without the verified
// voice model and the bundled Python tools for its platform and arch.

const fetchVoiceModel = require('./fetch-voice-model');
const fetchPythonTools = require('./fetch-python-tools');

module.exports = async function beforePack(context) {
  await fetchVoiceModel(context);
  await fetchPythonTools(context);
};
