// How the desktop app looks: its theme, the terminals' colours, and whether a
// notification makes a sound.

import { fail, ok, type Result } from '../result.js';

export const THEMES = ['system', 'dark', 'light'] as const;
/** `system` follows the operating system's choice. */
export type Theme = (typeof THEMES)[number];

/** The sixteen colours of a terminal, by the names colour scheme files use. */
export const SCHEME_COLOURS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'purple',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightPurple',
  'brightCyan',
  'brightWhite',
] as const;
export type SchemeColour = (typeof SCHEME_COLOURS)[number];

/** The terminals' colours, imported from a file. */
export type ColourScheme = {
  readonly name: string;
  readonly background: string;
  readonly foreground: string;
  readonly cursor?: string;
  readonly selection?: string;
} & Readonly<Record<SchemeColour, string>>;

export interface Appearance {
  readonly theme: Theme;
  /** The terminals' colours; the theme's own when absent. */
  readonly scheme?: ColourScheme;
  /** Whether a notification makes a sound; it does when absent. */
  readonly sound?: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system' };

export const COLOUR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * A colour scheme from a JSON file: an object with a name, a background, a
 * foreground and the sixteen colours, optionally `cursorColor` and
 * `selectionBackground`; or `{ "schemes": [...] }`, of which the first is read.
 */
export function parseColourScheme(text: string): Result<ColourScheme> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('not a JSON file');
  }
  if (typeof data === 'object' && data !== null && 'schemes' in data) {
    const schemes = data.schemes;
    data = Array.isArray(schemes) ? (schemes[0] as unknown) : undefined;
  }
  if (typeof data !== 'object' || data === null) return fail('not a colour scheme');
  const given = data as Record<string, unknown>;
  const name = typeof given.name === 'string' ? given.name.trim() : '';
  if (name === '') return fail('the scheme has no name');
  const colour = (key: string, value: unknown): Result<string> =>
    typeof value === 'string' && COLOUR_PATTERN.test(value)
      ? ok(value.toLowerCase())
      : fail(`${key} is not a colour like #1a2b3c`);
  const read: Record<string, string> = { name };
  for (const key of ['background', 'foreground', ...SCHEME_COLOURS]) {
    const value = colour(key, given[key]);
    if (!value.ok) return fail(value.error);
    read[key] = value.value;
  }
  for (const [from, to] of [
    ['cursorColor', 'cursor'],
    ['selectionBackground', 'selection'],
  ] as const) {
    if (given[from] === undefined) continue;
    const value = colour(from, given[from]);
    if (!value.ok) return fail(value.error);
    read[to] = value.value;
  }
  return ok(read as ColourScheme);
}
