// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Mirrors DEFAULT_TERMINAL_FONT in renderer/utils.js.
const DEFAULT_TERMINAL_FONT = "'Geist Mono', 'IBM Plex Mono', 'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace";

// Every Preferences save stores the font box as shown, so a stored past default isn't a choice.
const PAST_DEFAULTS = ["'IBM Plex Mono', 'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace"];

function terminalFontFamily(stored) {
  return stored && !PAST_DEFAULTS.includes(stored.trim()) ? stored : DEFAULT_TERMINAL_FONT;
}

module.exports = { DEFAULT_TERMINAL_FONT, terminalFontFamily };
