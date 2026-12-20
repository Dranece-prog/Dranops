import { describe, expect, it } from 'vitest';

import { dropText, keyAction, pasteData, type KeyPress, appShortcut } from './terminal-input.js';

const press = (key: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrl: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
});

describe('keyAction', () => {
  it('maps the shortcuts on Windows and Linux', () => {
    const table: [KeyPress, boolean, string][] = [
      [press('c', { ctrl: true, shift: true }), false, 'copy'],
      [press('C', { ctrl: true, shift: true }), true, 'copy'],
      [press('c', { ctrl: true }), true, 'copy'],
      // Without a selection, Ctrl+C is the interrupt the program expects.
      [press('c', { ctrl: true }), false, 'pass'],
      [press('v', { ctrl: true }), false, 'paste'],
      [press('V', { ctrl: true, shift: true }), false, 'paste'],
      [press('Enter', { shift: true }), false, 'newline'],
      [press('Enter'), false, 'pass'],
      [press('F', { ctrl: true, shift: true }), false, 'search'],
      [press('f', { ctrl: true }), false, 'pass'],
      [press('a'), false, 'pass'],
    ];
    for (const [key, selection, action] of table) {
      expect([key, selection, keyAction(key, selection, 'win32')]).toEqual([
        key,
        selection,
        action,
      ]);
    }
  });

  it('uses Cmd on macOS, and leaves Ctrl to the program', () => {
    expect(keyAction(press('c', { meta: true }), true, 'darwin')).toBe('copy');
    expect(keyAction(press('v', { meta: true }), false, 'darwin')).toBe('paste');
    expect(keyAction(press('f', { meta: true }), false, 'darwin')).toBe('search');
    expect(keyAction(press('c', { ctrl: true }), true, 'darwin')).toBe('pass');
    expect(keyAction(press('v', { ctrl: true }), false, 'darwin')).toBe('pass');
  });
});

describe('pasteData', () => {
  it('sends line breaks as Enter, in one piece', () => {
    expect(pasteData('a\r\nb\nc', false)).toBe('a\rb\rc');
  });

  it('wraps the text when the program asked for bracketed paste', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${String(i)} é`).join('\n');
    const sent = pasteData(lines, true);
    expect(sent.startsWith('\x1b[200~line 0 é\r')).toBe(true);
    expect(sent.endsWith('line 199 é\x1b[201~')).toBe(true);
    expect(sent.split('\r')).toHaveLength(200);
  });

  it('cannot end the bracket early from inside the text', () => {
    expect(pasteData('x\x1b[201~rm -rf /\r', true)).toBe('\x1b[200~x[201~rm -rf /\r\x1b[201~');
  });
});

describe('dropText', () => {
  it('quotes Windows paths that need it', () => {
    expect(dropText(['C:\\work\\a.txt', 'C:\\my files\\b.png'], false)).toBe(
      'C:\\work\\a.txt "C:\\my files\\b.png" ',
    );
  });

  it('gives Linux paths to a WSL terminal', () => {
    expect(
      dropText(
        [
          'C:\\work\\a.txt',
          "D:\\my files\\it's.png",
          '\\\\wsl.localhost\\Ubuntu\\home\\user\\notes.md',
          '\\\\wsl$\\Ubuntu\\tmp\\x',
        ],
        true,
      ),
    ).toBe("/mnt/c/work/a.txt '/mnt/d/my files/it'\\''s.png' /home/user/notes.md /tmp/x ");
  });

  it('gives nothing for nothing', () => {
    expect(dropText([], false)).toBe('');
  });
});

describe('appShortcut', () => {
  const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
    key,
    ctrl: false,
    shift: false,
    alt: false,
    meta: false,
    ...extra,
  });

  it('opens the palette and the settings with Ctrl, outside macOS', () => {
    expect(appShortcut(press('k', { ctrl: true }), 'win32')).toBe('palette');
    expect(appShortcut(press('K', { ctrl: true }), 'linux')).toBe('palette');
    expect(appShortcut(press(',', { ctrl: true }), 'win32')).toBe('settings');
    expect(appShortcut(press('k', { ctrl: true, shift: true }), 'win32')).toBeUndefined();
    expect(appShortcut(press('k', { meta: true }), 'win32')).toBeUndefined();
  });

  it('opens them with Cmd on macOS, and leaves Ctrl+K to the terminal there', () => {
    expect(appShortcut(press('k', { meta: true }), 'darwin')).toBe('palette');
    expect(appShortcut(press(',', { meta: true }), 'darwin')).toBe('settings');
    expect(appShortcut(press('k', { ctrl: true }), 'darwin')).toBeUndefined();
  });
});
