import { describe, expect, it } from 'vitest';

import { SCHEME_COLOURS, type ColourScheme } from '@dranops/core';

import { terminalTheme } from './terminal-theme.js';

const SCHEME = {
  name: 'Harbour',
  background: '#101418',
  foreground: '#d8dee9',
  ...Object.fromEntries(SCHEME_COLOURS.map((c, i) => [c, `#0000${String(10 + i)}`])),
} as ColourScheme;

describe('terminalTheme', () => {
  it('follows the theme when no scheme was imported', () => {
    expect(terminalTheme(undefined, true).background).toBe('#161615');
    expect(terminalTheme(undefined, false).background).toBe('#ffffff');
  });

  it("gives a scheme's sixteen colours, purple as magenta, the same in both themes", () => {
    const theme = terminalTheme(SCHEME, false);
    expect(theme).toEqual(terminalTheme(SCHEME, true));
    expect(theme.background).toBe('#101418');
    expect(theme.cursor).toBe('#d8dee9');
    expect(theme.magenta).toBe(SCHEME.purple);
    expect(theme.brightMagenta).toBe(SCHEME.brightPurple);
    expect(theme.brightWhite).toBe(SCHEME.brightWhite);
  });
});
