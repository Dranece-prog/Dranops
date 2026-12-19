import { describe, expect, it } from 'vitest';

import { parseColourScheme, SCHEME_COLOURS } from './appearance.js';

const colours = Object.fromEntries(
  SCHEME_COLOURS.map((name, i) => [name, `#0000${String(10 + i)}`]),
);

describe('parseColourScheme', () => {
  it('reads a JSON scheme: a name, the background, the foreground and the sixteen colours', () => {
    const text = JSON.stringify({
      name: 'Harbour',
      background: '#101418',
      foreground: '#D8DEE9',
      cursorColor: '#ffffff',
      selectionBackground: '#334455',
      ...colours,
      extra: 'kept out',
    });
    const parsed = parseColourScheme(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({
      name: 'Harbour',
      background: '#101418',
      foreground: '#d8dee9',
      cursor: '#ffffff',
      selection: '#334455',
    });
    expect(parsed.value.red).toBe('#000011');
    expect(Object.keys(parsed.value)).not.toContain('extra');
  });

  it('takes the first scheme of a file that holds a list of them', () => {
    const text = JSON.stringify({
      schemes: [{ name: 'One', background: '#000000', foreground: '#ffffff', ...colours }],
    });
    const parsed = parseColourScheme(text);
    expect(parsed.ok && parsed.value.name).toBe('One');
  });

  it('reads a settings file with comments and trailing commas, as terminals write them', () => {
    const list = Object.entries(colours)
      .map(([key, value]) => `"${key}": "${value}"`)
      .join(',\n');
    const text = `// Exported by hand
{
  /* the schemes */
  "schemes": [
    {
      "name": "Night // shift", // a slash pair inside a string stays
      "background": "#000000",
      "foreground": "#ffffff",
      ${list},
    },
  ],
}`;
    const parsed = parseColourScheme(text);
    expect(parsed.ok && parsed.value.name).toBe('Night // shift');
  });

  it('says what is wrong', () => {
    expect(parseColourScheme('not json')).toEqual({ ok: false, error: 'not a JSON file' });
    const noRed = {
      name: 'X',
      background: '#000000',
      foreground: '#ffffff',
      ...colours,
      red: 'red',
    };
    expect(parseColourScheme(JSON.stringify(noRed))).toEqual({
      ok: false,
      error: 'red is not a colour like #1a2b3c',
    });
    const noBlue = Object.fromEntries(Object.entries(noRed).filter(([key]) => key !== 'blue'));
    expect(parseColourScheme(JSON.stringify(noBlue))).toMatchObject({ ok: false });
    expect(parseColourScheme(JSON.stringify({ ...noRed, name: '' }))).toEqual({
      ok: false,
      error: 'the scheme has no name',
    });
  });
});
