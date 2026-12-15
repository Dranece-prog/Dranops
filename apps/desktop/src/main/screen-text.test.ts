import { describe, expect, it } from 'vitest';

import { screenText } from './screen-text.js';

describe('screenText', () => {
  it('gives the lines a terminal shows, not the codes that drew them', async () => {
    // As a pseudo-console draws: clear, then cursor moves instead of line breaks.
    const output =
      '\x1b[?25l\x1b[2J\x1b[m\x1b[H\r\n\r\n\x1b[3;1HPS C:\\work> \x1b[32mdir\x1b[0m\x1b[4;1H' +
      '    Directory: C:\\work\x1b[6;1HMode   Name\x1b[7;1H----   ----\x1b[8;1Hd----  src' +
      '\x1b[10;1HPS C:\\work> \x1b[?25h';
    expect(await screenText(output, { cols: 80 })).toBe(
      [
        'PS C:\\work> dir',
        '    Directory: C:\\work',
        '',
        'Mode   Name',
        '----   ----',
        'd----  src',
        '',
        'PS C:\\work>',
      ].join('\r\n'),
    );
  });

  it('joins a line the terminal wrapped, and keeps accents and wide characters', async () => {
    expect(await screenText(`${'a'.repeat(15)}é\r\n漢字 ok\r\n`, { cols: 10 })).toBe(
      `${'a'.repeat(15)}é\r\n漢字 ok`,
    );
  });

  it('keeps what scrolled out of the screen, up to a limit, from the end', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${String(i)}`);
    const text = await screenText(lines.join('\r\n'), { cols: 80 }, 100);
    expect(text.split('\r\n')).toEqual(lines.slice(-100));
  });

  it('draws at the height the output was drawn for: a pseudo-console places lines by row', async () => {
    // Drawn on a screen of 3 rows: the line break scrolls, then row 3 is the new last line.
    const output = 'a\r\nb\r\nc\r\n\x1b[3;1Hd';
    expect(await screenText(output, { cols: 80, rows: 3 })).toBe('a\r\nb\r\nc\r\nd');
  });

  it('gives nothing for nothing', async () => {
    expect(await screenText('', { cols: 80 })).toBe('');
    expect(await screenText('\x1b[2J\r\n\r\n', { cols: 80 })).toBe('');
  });
});
