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
 * JSON with what terminals' settings files allow besides: line and block
 * comments, and a comma before a closing bracket. Strings are left as they are.
 */
function plainJson(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (c === ',') {
      let j = i + 1;
      let rest = '';
      // Skip blanks and comments to see what follows the comma.
      while (j < text.length) {
        if (/\s/.test(text[j] ?? '')) j += 1;
        else if (text[j] === '/' && text[j + 1] === '/') {
          while (j < text.length && text[j] !== '\n') j += 1;
        } else if (text[j] === '/' && text[j + 1] === '*') {
          const end = text.indexOf('*/', j + 2);
          j = end === -1 ? text.length : end + 2;
        } else {
          rest = text[j] ?? '';
          break;
        }
      }
      if (rest !== '}' && rest !== ']') out += c;
      i += 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * A colour scheme from a JSON file (comments allowed): an object with a name, a background, a
 * foreground and the sixteen colours, optionally `cursorColor` and
 * `selectionBackground`; or `{ "schemes": [...] }`, of which the first is read.
 */
export function parseColourScheme(text: string): Result<ColourScheme> {
  let data: unknown;
  try {
    data = JSON.parse(plainJson(text));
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
