import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTextFile, listMarkdownFiles, replaceTextFile } from './agent-files.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops agents '));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('agent files', () => {
  it('lists Markdown files under a folder, sub-folders included, and none for a missing folder', async () => {
    mkdirSync(path.join(dir, 'review'), { recursive: true });
    writeFileSync(path.join(dir, 'a.md'), 'A');
    writeFileSync(path.join(dir, 'review', 'b.md'), 'B');
    writeFileSync(path.join(dir, 'notes.txt'), 'not an agent');
    expect(await listMarkdownFiles(dir)).toEqual([
      { file: path.join(dir, 'a.md'), text: 'A' },
      { file: path.join(dir, 'review', 'b.md'), text: 'B' },
    ]);
    expect(await listMarkdownFiles(path.join(dir, 'missing'))).toEqual([]);
  });

  it('creates a file and its folders, never over an existing one', async () => {
    const file = path.join(dir, '.claude', 'agents', 'x.md');
    expect(await createTextFile(file, 'first')).toEqual({ ok: true, value: undefined });
    expect(await createTextFile(file, 'second')).toEqual({
      ok: false,
      error: `${file} exists already.`,
    });
    expect(readFileSync(file, 'utf8')).toBe('first');
  });

  it('replaces a file only while it holds what was read', async () => {
    const file = path.join(dir, 'x.md');
    writeFileSync(file, 'read');
    expect(await replaceTextFile(file, 'read', 'new')).toEqual({ ok: true, value: undefined });
    expect(readFileSync(file, 'utf8')).toBe('new');
    expect(await replaceTextFile(file, 'read', 'newer')).toEqual({
      ok: false,
      error: `${file} changed while it was being edited: nothing was written.`,
    });
    expect(readFileSync(file, 'utf8')).toBe('new');
  });
});
