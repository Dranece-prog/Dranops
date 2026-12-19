// The terminals' colours, from the theme or an imported colour scheme.

import type { ColourScheme } from '@dranops/core';
import type { ITheme } from '@xterm/xterm';

/** The terminals' colours: an imported scheme's, else the theme's own. */
export function terminalTheme(scheme: ColourScheme | undefined, dark: boolean): ITheme {
  if (scheme !== undefined) {
    return {
      background: scheme.background,
      foreground: scheme.foreground,
      cursor: scheme.cursor ?? scheme.foreground,
      ...(scheme.selection !== undefined ? { selectionBackground: scheme.selection } : {}),
      black: scheme.black,
      red: scheme.red,
      green: scheme.green,
      yellow: scheme.yellow,
      blue: scheme.blue,
      magenta: scheme.purple,
      cyan: scheme.cyan,
      white: scheme.white,
      brightBlack: scheme.brightBlack,
      brightRed: scheme.brightRed,
      brightGreen: scheme.brightGreen,
      brightYellow: scheme.brightYellow,
      brightBlue: scheme.brightBlue,
      brightMagenta: scheme.brightPurple,
      brightCyan: scheme.brightCyan,
      brightWhite: scheme.brightWhite,
    };
  }
  return dark
    ? {
        background: '#161615',
        foreground: '#ececea',
        cursor: '#ececea',
        selectionBackground: '#3d5a8a',
      }
    : {
        background: '#ffffff',
        foreground: '#1d1d1b',
        cursor: '#1d1d1b',
        selectionBackground: '#bcd0f2',
      };
}
