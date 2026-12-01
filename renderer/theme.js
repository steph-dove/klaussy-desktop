// Copyright 2026 Dovatech LLC. SPDX-License-Identifier: LicenseRef-Sustainable-Use-1.0
// Theme manager — presets + CSS custom properties
window.ThemeManager = (function () {
  var presets = {
    dark: {
      name: 'Dark',
      // Maussian navy with an elevation ladder (bg -> sidebar -> surface ->
      // hover) so panels separate without hard lines; inputs sit recessed.
      // Lime fills action buttons, violet carries focus/selection/links, teal
      // is running and success.
      bg: '#0b0f19', sidebarBg: '#101524', border: '#252d44', borderStrong: '#66708f',
      primary: '#c6f432', primaryHover: '#d4f85e',
      accent: '#a794ff', accentHover: '#bcadff',
      text: '#e9ebf3', textMuted: '#9ca3b8', textDim: '#8f97ad',
      surface: '#161c2e', surfaceHover: '#1f2740',
      inputBg: '#070a12', success: '#2dd4bf', error: '#f26a61', warning: '#c8951b',
      diffSelection: '#2a2163',
      diffHunkBg: '#1b1a3a', diffHunkFg: '#b3a4ff',
      // termFg softer than the UI text: pure white in a full terminal is
      // fatiguing.
      termBg: '#090d16', termFg: '#d4d8e4', termCursor: '#c6f432', termSelection: 'rgba(109, 74, 255, 0.35)',
      // Slightly desaturated ANSI palette so agent output reads as calm and
      // cohesive instead of harsh primary colors.
      termAnsi: {
        black: '#262d40', red: '#f0796f', green: '#a8d84a', yellow: '#e3c179',
        blue: '#8fa8ff', magenta: '#b9a4ff', cyan: '#4fd8c6', white: '#c8ccd8',
        brightBlack: '#555e78', brightRed: '#ff8b80', brightGreen: '#c6f432', brightYellow: '#f0d089',
        brightBlue: '#a9bcff', brightMagenta: '#cfc1ff', brightCyan: '#7ae6d8', brightWhite: '#f0f2f8',
      },
    },
    midnight: {
      name: 'Midnight',
      bg: '#0d1117', sidebarBg: '#161b22', border: '#30363d', borderStrong: '#657180',
      accent: '#58a6ff', accentHover: '#79c0ff',
      text: '#c9d1d9', textMuted: '#97a0a8', textDim: '#999fa8',
      surface: '#21262d', surfaceHover: '#30363d',
      inputBg: '#0d1117', success: '#3fb950', error: '#f9766f', warning: '#c9961d',
      diffSelection: '#003069',
      termBg: '#0d1117', termFg: '#c9d1d9', termCursor: '#58a6ff', termSelection: '#58a6ff44',
    },
    monokai: {
      name: 'Monokai',
      bg: '#272822', sidebarBg: '#1e1f1c', border: '#3e3d32', borderStrong: '#8c8971',
      accent: '#a6e22e', accentHover: '#b6f23e',
      text: '#f8f8f2', textMuted: '#bbb8aa', textDim: '#b7b7b2',
      surface: '#3e3d32', surfaceHover: '#49483e',
      inputBg: '#272822', success: '#a6e22e', error: '#fc99bd', warning: '#ddb148',
      diffSelection: '#1b4509',
      diffDelFg: '#ffa1a1',
      termBg: '#272822', termFg: '#f8f8f2', termCursor: '#f92672', termSelection: '#a6e22e44',
    },
    nord: {
      name: 'Nord',
      bg: '#2e3440', sidebarBg: '#3b4252', border: '#4c566a', borderStrong: '#909bb0',
      accent: '#aad2de', accentHover: '#8fbcbb',
      text: '#eceff4', textMuted: '#d8dee9', textDim: '#c5cdd8',
      surface: '#434c5e', surfaceHover: '#4c566a',
      inputBg: '#2e3440', success: '#bfd2af', error: '#e6c3c6', warning: '#ecc770',
      diffSelection: '#003c6c',
      diffAddFg: '#86e486', diffDelFg: '#ffbcbc',
      termBg: '#2e3440', termFg: '#eceff4', termCursor: '#88c0d0', termSelection: '#88c0d044',
    },
    solarized: {
      name: 'Solarized',
      bg: '#002b36', sidebarBg: '#073642', border: '#586e75', borderStrong: '#668088',
      accent: '#60ace2', accentHover: '#2aa198',
      text: '#9aa8aa', textMuted: '#96a8ae', textDim: '#96a8ae',
      surface: '#073642', surfaceHover: '#0a4050',
      inputBg: '#002b36', success: '#9cae1f', error: '#eb8a89', warning: '#cd9f30',
      diffSelection: '#0d3d4e',
      // Solarized body text has the least headroom, so its selection tint stays faint enough to keep 4.5:1.
      accentDimAlpha: 0.09,
      termBg: '#002b36', termFg: '#839496', termCursor: '#268bd2', termSelection: '#268bd244',
    },
    rose: {
      name: 'Rose Pine',
      bg: '#191724', sidebarBg: '#1f1d2e', border: '#26233a', borderStrong: '#7069a4',
      accent: '#c4a7e7', accentHover: '#ebbcba',
      text: '#e0def4', textMuted: '#938fac', textDim: '#928fa6',
      surface: '#26233a', surfaceHover: '#2a2837',
      inputBg: '#191724', success: '#9ccfd8', error: '#eb6f92', warning: '#c8951b',
      diffSelection: '#3c1851',
      termBg: '#191724', termFg: '#e0def4', termCursor: '#c4a7e7', termSelection: '#c4a7e744',
    },
    synthwave: {
      name: 'Synthwave \'84',
      bg: '#2b213a', sidebarBg: '#241b2f', border: '#372948', borderStrong: '#8a6dac',
      accent: '#ff7edb', accentHover: '#f97e72',
      text: '#f0eff5', textMuted: '#b6b1cf', textDim: '#a4a1b7',
      surface: '#372948', surfaceHover: '#423257',
      inputBg: '#1e1628', success: '#36f9f6', error: '#fe7a82', warning: '#cc9c2b',
      diffSelection: '#601e51',
      termBg: '#261e35', termFg: '#f0eff5', termCursor: '#ff7edb', termSelection: 'rgba(255, 126, 219, 0.25)',
      termAnsi: {
        black: '#1e1628', red: '#fe4450', green: '#72f1b8', yellow: '#fede5d',
        blue: '#36f9f6', magenta: '#ff7edb', cyan: '#01cdfe', white: '#f0eff5',
        brightBlack: '#524366', brightRed: '#ff6b75', brightGreen: '#90f7ca', brightYellow: '#ffe27a',
        brightBlue: '#73fbfd', brightMagenta: '#ff9ee2', brightCyan: '#38dbff', brightWhite: '#ffffff',
      }
    },
    gruvbox: {
      name: 'Gruvbox',
      bg: '#282828', sidebarBg: '#1d2021', border: '#3c3836', borderStrong: '#8b827e',
      accent: '#fea65e', accentHover: '#d65d0e',
      text: '#ebdbb2', textMuted: '#c3b9ab', textDim: '#c1b9b0',
      surface: '#3c3836', surfaceHover: '#504945',
      inputBg: '#282828', success: '#bec13a', error: '#fda398', warning: '#dcb65c',
      diffSelection: '#602a03',
      diffDelFg: '#ffa1a1',
      termBg: '#282828', termFg: '#ebdbb2', termCursor: '#fe8019', termSelection: 'rgba(254, 128, 25, 0.25)',
      termAnsi: {
        black: '#282828', red: '#cc241d', green: '#98971a', yellow: '#d79921',
        blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#a89984',
        brightBlack: '#928374', brightRed: '#fb4934', brightGreen: '#b8bb26', brightYellow: '#fabd2f',
        brightBlue: '#83a598', brightMagenta: '#d3869b', brightCyan: '#8ec07c', brightWhite: '#ebdbb2',
      }
    },
    catppuccin: {
      name: 'Catppuccin',
      bg: '#1e1e2e', sidebarBg: '#11111b', border: '#313244', borderStrong: '#797b9f',
      accent: '#cca8f7', accentHover: '#f5c2e7',
      text: '#cdd6f4', textMuted: '#b1b7cf', textDim: '#b1b7cf',
      surface: '#313244', surfaceHover: '#45475a',
      inputBg: '#1e1e2e', success: '#a6e3a1', error: '#f59fb7', warning: '#d7b35b',
      diffSelection: '#512a63',
      diffDelFg: '#ff9c9c',
      termBg: '#1e1e2e', termFg: '#cdd6f4', termCursor: '#f5e0dc', termSelection: 'rgba(203, 166, 247, 0.25)',
      termAnsi: {
        black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af',
        blue: '#89b4fa', magenta: '#cba6f7', cyan: '#94e2d5', white: '#bac2de',
        brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af',
        brightBlue: '#89b4fa', brightMagenta: '#cba6f7', brightCyan: '#94e2d5', brightWhite: '#a6adc8',
      }
    },
    tokyo: {
      name: 'Tokyo Night',
      bg: '#1a1b26', sidebarBg: '#16161e', border: '#24283b', borderStrong: '#6670a2',
      accent: '#7aa2f7', accentHover: '#89ddff',
      text: '#a9b1d6', textMuted: '#9b9eb3', textDim: '#9b9eb3',
      surface: '#24283b', surfaceHover: '#2f3549',
      inputBg: '#1a1b26', success: '#9ece6a', error: '#f7768e', warning: '#c9961d',
      diffSelection: '#24306c',
      termBg: '#1a1b26', termFg: '#a9b1d6', termCursor: '#c0caf5', termSelection: 'rgba(122, 162, 247, 0.25)',
      termAnsi: {
        black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68',
        blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
        brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68',
        brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5',
      }
    },
    light: {
      name: 'Light',
      // Maussian light: a cool, faintly violet off-white ground (#f6f6fc) with
      // panels stepping down from it and white inputs. Lime can't hold contrast
      // on white, so action buttons are brand violet with white text (5.1:1);
      // teal darkened so success text holds 4.5:1.
      bg: '#f6f6fc', sidebarBg: '#f0f0f9', border: '#d3d4e6', borderStrong: '#7a7d96',
      primary: '#6d4aff', primaryHover: '#5b3ae0',
      accent: '#5b3ae0', accentHover: '#6d4aff',
      text: '#121626', textMuted: '#4f546b', textDim: '#4f546b',
      surface: '#eeeef8', surfaceHover: '#e6e6f3',
      inputBg: '#ffffff', success: '#0c6b63', error: '#ce0b00', warning: '#816112',
      diffSelection: '#fff0a0',
      // The mouse's violet backlight, fainter so it still reads as light on white.
      mouseGlowAlpha: 0.28,
      topbarShadow: '0 1px 10px rgba(18, 22, 38, 0.1)',
      termBg: '#fbfbfe', termFg: '#121626', termCursor: '#6d4aff', termSelection: 'rgba(109, 74, 255, 0.2)',
      // On a light background, the ANSI "white" colors are the trap: programs
      // assume a dark terminal and emit white / bright-white foreground text,
      // which vanishes on white. So white maps to a readable gray and
      // brightWhite to a dark gray (NOT near-white) — the bright/emphasis color
      // on a light theme should be the highest-contrast, i.e. dark.
      termAnsi: {
        black: '#1c1c1e', red: '#c41a16', green: '#007400', yellow: '#b5890a',
        blue: '#0451a5', magenta: '#a626a4', cyan: '#0b7261', white: '#6e6e73',
        brightBlack: '#6e6e73', brightRed: '#cf222e', brightGreen: '#1a7f37', brightYellow: '#a67c00',
        brightBlue: '#0969da', brightMagenta: '#8b57ce', brightCyan: '#0e8585', brightWhite: '#48484a',
      },
      diffText: '#24292f',
      // Add/del foregrounds double as text (sidebar counts, PR chips, errors), so they hold 4.5:1 on their tinted chips too.
      diffAddBg: 'rgba(35, 134, 54, 0.1)', diffAddFg: '#15662c',
      diffDelBg: 'rgba(218, 54, 51, 0.1)', diffDelFg: '#b01d27',
      diffHunkBg: '#efebff', diffHunkFg: '#5b3ae0',
      lightSyntax: true,
    },
  };

  // Text on a filled colour (buttons, badges) uses whichever of white or near-black contrasts more.
  function luminance(hexColor) {
    var h = hexColor.replace('#', '');
    return [0, 2, 4].map(function (i) {
      var v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }).reduce(function (sum, v, i) { return sum + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
  }
  function readableOn(fill) {
    var l = luminance(fill);
    return (1.05 / (l + 0.05)) >= ((l + 0.05) / (luminance('#0b0b0f') + 0.05)) ? '#ffffff' : '#0b0b0f';
  }

  var currentPreset = 'dark';
  var resolvedSystemPreset = 'dark';
  var isSystemMode = false;

  function init() {
    window.klaus.ui.getTheme().then(function (theme) {
      if (theme && theme.preset === 'system') {
        applySystem(false);
      } else if (theme && theme.preset && presets[theme.preset]) {
        apply(theme.preset, { persist: false });
      } else {
        apply('dark', { persist: false });
      }
    });

    // In a browser the system theme is the browser's (the helper can't see
    // the OS appearance, and says light): follow prefers-color-scheme.
    var browserScheme = browserDarkQuery();
    var onScheme = function (e) {
      if (isSystemMode) {
        resolvedSystemPreset = e.matches ? 'dark' : 'light';
        applyPresetColors(resolvedSystemPreset);
      }
    };
    // addListener for older Safari; if neither, main's signal below is used.
    var following = false;
    if (browserScheme && browserScheme.addEventListener) { browserScheme.addEventListener('change', onScheme); following = true; }
    else if (browserScheme && browserScheme.addListener) { browserScheme.addListener(onScheme); following = true; }

    // Listen for system theme changes from main process
    if (window.klaus.ui.onSystemThemeChanged && !following) {
      window.klaus.ui.onSystemThemeChanged(function (isDark) {
        if (isSystemMode) {
          resolvedSystemPreset = isDark ? 'dark' : 'light';
          applyPresetColors(resolvedSystemPreset);
        }
      });
    }

    // Another window picked a theme; follow it without writing it back.
    if (window.klaus.ui.onThemeChanged) {
      window.klaus.ui.onThemeChanged(function (theme) {
        if (theme && theme.preset) apply(theme.preset, { persist: false });
      });
    }
  }

  // The browser's own light/dark setting, when this page runs in a browser
  // (web/bridge.js sets __maussianProcess); null in the desktop app.
  function browserDarkQuery() {
    if (!window.__maussianProcess || !window.matchMedia) return null;
    return window.matchMedia('(prefers-color-scheme: dark)');
  }

  function applySystem(persist) {
    isSystemMode = true;
    currentPreset = 'system';
    if (persist !== false) window.klaus.ui.setTheme({ preset: 'system' });
    var browserScheme = browserDarkQuery();
    if (browserScheme) {
      resolvedSystemPreset = browserScheme.matches ? 'dark' : 'light';
      applyPresetColors(resolvedSystemPreset);
      return;
    }
    // Ask main process for current system theme
    if (window.klaus.ui.getSystemTheme) {
      window.klaus.ui.getSystemTheme().then(function (isDark) {
        resolvedSystemPreset = isDark ? 'dark' : 'light';
        applyPresetColors(resolvedSystemPreset);
      });
    }
  }

  function withAlpha(hexColor, alpha) {
    var h = hexColor.replace('#', '');
    return 'rgba(' + [0, 2, 4].map(function (i) { return parseInt(h.slice(i, i + 2), 16); }).join(', ') + ', ' + alpha + ')';
  }

  // The CSS custom properties a preset sets, including the fallbacks for presets that leave a token out.
  function cssVars(presetName) {
    var theme = presets[presetName];
    if (!theme) return null;
    return {
      '--bg': theme.bg,
      '--sidebar-bg': theme.sidebarBg,
      '--border': theme.border,
      '--border-strong': theme.borderStrong,
      // Presets without their own primary fill buttons with the accent, as before.
      '--primary': theme.primary || theme.accent,
      '--primary-hover': theme.primary ? (theme.primaryHover || theme.primary) : theme.accentHover,
      '--primary-dim': withAlpha(theme.primary || theme.accent, 0.16),
      '--primary-contrast': readableOn(theme.primary || theme.accent),
      '--mouse-glow-alpha': String(theme.mouseGlowAlpha || 0.6),
      '--topbar-shadow': theme.topbarShadow || '0 2px 12px rgba(0, 0, 0, 0.5)',
      '--accent': theme.accent,
      '--accent-hover': theme.accentHover,
      '--accent-dim': withAlpha(theme.accent, theme.accentDimAlpha || 0.16),
      '--text': theme.text,
      '--text-muted': theme.textMuted,
      '--text-dim': theme.textDim,
      '--surface': theme.surface,
      '--surface-hover': theme.surfaceHover,
      '--input-bg': theme.inputBg,
      '--success': theme.success,
      '--error': theme.error,
      '--accent-contrast': readableOn(theme.accent),
      '--success-contrast': readableOn(theme.success),
      '--error-contrast': readableOn(theme.error),
      '--warning': theme.warning,
      '--warning-contrast': readableOn(theme.warning),
      '--term-bg': theme.termBg,
      '--term-fg': theme.termFg,
      '--term-cursor': theme.termCursor,
      '--term-selection': theme.termSelection,
      '--diff-text': theme.diffText || '#9CDCFE',
      '--diff-add-bg': theme.diffAddBg || 'rgba(35, 134, 54, 0.15)',
      '--diff-add-fg': theme.diffAddFg || '#7ce27c',
      '--diff-del-bg': theme.diffDelBg || 'rgba(218, 54, 51, 0.15)',
      '--diff-del-fg': theme.diffDelFg || '#ff8a8a',
      '--diff-hunk-bg': theme.diffHunkBg || '#1a2a3a',
      '--diff-hunk-fg': theme.diffHunkFg || '#7cace2',
      // Opaque so add/del line tints underneath can't change it; diff, syntax, hunk, file-header and meta text keep 4.5:1 on it.
      '--diff-selection': theme.diffSelection,
    };
  }

  function applyPresetColors(presetName) {
    var theme = presets[presetName];
    if (!theme) return;

    var root = document.documentElement;
    var vars = cssVars(presetName);
    Object.keys(vars).forEach(function (name) { root.style.setProperty(name, vars[name]); });
    // Toggle light syntax highlighting class
    document.body.classList.toggle('light-syntax', !!theme.lightSyntax);

    window.dispatchEvent(new CustomEvent('theme-changed'));
  }

  function apply(presetName, opts) {
    var persist = !(opts && opts.persist === false);
    if (presetName === 'system') {
      applySystem(persist);
      return;
    }
    isSystemMode = false;
    var theme = presets[presetName];
    if (!theme) return;
    currentPreset = presetName;
    applyPresetColors(presetName);
    if (persist) window.klaus.ui.setTheme({ preset: presetName });
  }

  // #rgb/#rrggbb <-> [h, s, l] (0-360, 0-1, 0-1).
  function hexToHsl(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h.replace(/./g, '$&$&');
    var rgb = [0, 2, 4].map(function (i) { return parseInt(h.slice(i, i + 2), 16) / 255; });
    var max = Math.max.apply(null, rgb), min = Math.min.apply(null, rgb);
    var l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l];
    var sat = d / (1 - Math.abs(2 * l - 1));
    var hue = max === rgb[0] ? ((rgb[1] - rgb[2]) / d) % 6 : max === rgb[1] ? (rgb[2] - rgb[0]) / d + 2 : (rgb[0] - rgb[1]) / d + 4;
    return [(hue * 60 + 360) % 360, sat, l];
  }
  function hslToHex(hue, sat, l) {
    var c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((hue / 60) % 2 - 1)), m = l - c / 2;
    var rgb = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + rgb.map(function (v) { return ('0' + Math.round((v + m) * 255).toString(16)).slice(-2); }).join('');
  }

  var ANSI_HUES = { blue: 220, magenta: 300, cyan: 185 };
  var BRIGHT_LIFT = 0.08;        // how much lighter (on dark) a bright colour is than its normal one
  var LIGHT_BG_LUMINANCE = 0.18; // where white and near-black text contrast equally, as in readableOn
  var READABLE_RATIO = 4.5;
  var LIGHTNESS_STEP = 0.02;     // 40 steps covers the whole lightness range

  // For presets without their own palette: red, green and yellow are the theme's status colors, and
  // blue, magenta and cyan keep their hue but take the accent's saturation and lightness, so a green
  // accent (Monokai) doesn't turn "blue" output green. Every colour text uses is moved until it
  // reads on the terminal background; black and bright black stay dim, as ANSI intends (xterm's
  // minimumContrastRatio lifts them where they're used as text).
  function derivedAnsi(t) {
    var bgLum = luminance(t.termBg);
    var light = bgLum > LIGHT_BG_LUMINANCE;
    var acc = hexToHsl(t.accent);
    var readable = function (hue, sat, l) {
      var hex = hslToHex(hue, sat, l);
      for (var i = 0; i < 1 / LIGHTNESS_STEP; i++) {
        var lum = luminance(hex);
        if ((Math.max(lum, bgLum) + 0.05) / (Math.min(lum, bgLum) + 0.05) >= READABLE_RATIO) break;
        l = Math.min(0.95, Math.max(0.05, l + (light ? -LIGHTNESS_STEP : LIGHTNESS_STEP)));
        hex = hslToHex(hue, sat, l);
      }
      return hex;
    };
    var lift = function (hex, by) { var c = hexToHsl(hex); return readable(c[0], c[1], c[2] + (light ? -by : by)); };
    var tint = function (hue, by) { return readable(hue, acc[1], acc[2] + (light ? -by : by)); };
    return {
      black: light ? t.text : t.surface, red: lift(t.error, 0), green: lift(t.success, 0), yellow: lift(t.warning, 0),
      blue: tint(ANSI_HUES.blue, 0), magenta: tint(ANSI_HUES.magenta, 0), cyan: tint(ANSI_HUES.cyan, 0),
      white: lift(light ? t.surfaceHover : t.textMuted, 0),
      brightBlack: t.textDim, brightRed: lift(t.error, BRIGHT_LIFT), brightGreen: lift(t.success, BRIGHT_LIFT),
      brightYellow: lift(t.warning, BRIGHT_LIFT), brightBlue: tint(ANSI_HUES.blue, BRIGHT_LIFT),
      brightMagenta: tint(ANSI_HUES.magenta, BRIGHT_LIFT), brightCyan: tint(ANSI_HUES.cyan, BRIGHT_LIFT),
      brightWhite: lift(light ? t.surface : t.text, 0),
    };
  }

  function getTerminalTheme() {
    var theme = presets[currentPreset === 'system' ? resolvedSystemPreset : currentPreset];
    return Object.assign({
      background: theme.termBg,
      foreground: theme.termFg,
      cursor: theme.termCursor,
      selectionBackground: theme.termSelection,
    }, theme.termAnsi || derivedAnsi(theme));
  }

  function getPresetList() {
    var list = [{ id: 'system', name: 'Match System' }];
    Object.keys(presets).forEach(function (id) {
      list.push({ id: id, name: presets[id].name });
    });
    return list;
  }

  function getCurrent() {
    return currentPreset;
  }

  return { init: init, apply: apply, getTerminalTheme: getTerminalTheme, getPresetList: getPresetList, getCurrent: getCurrent, presets: presets, cssVars: cssVars };
})();
