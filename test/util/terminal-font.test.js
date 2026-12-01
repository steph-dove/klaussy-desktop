require('../setup');
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_TERMINAL_FONT, terminalFontFamily } = require('../../main/util/terminal-font');

test('no stored font, or a stored old default, gets the current default', () => {
  assert.equal(terminalFontFamily(undefined), DEFAULT_TERMINAL_FONT);
  assert.equal(terminalFontFamily(''), DEFAULT_TERMINAL_FONT);
  assert.equal(terminalFontFamily("'IBM Plex Mono', 'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace"), DEFAULT_TERMINAL_FONT);
});

test('a font someone typed in is kept', () => {
  assert.equal(terminalFontFamily('JetBrains Mono'), 'JetBrains Mono');
  assert.equal(terminalFontFamily("'IBM Plex Mono', monospace"), "'IBM Plex Mono', monospace");
});

// The renderer can't require main, so each keeps a copy; this keeps them equal.
test('main and the renderer agree on the default', () => {
  global.window = global.window || {};
  require('../../renderer/utils');
  const symbols = ", 'Symbols Nerd Font Mono'";
  assert.equal(global.window.AppUtils.terminalFont(), DEFAULT_TERMINAL_FONT + symbols);
});
