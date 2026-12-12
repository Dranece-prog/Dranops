import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { folderSize, wslFolderSize } from './folder-size.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops-size-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('folderSize', () => {
  it('adds the files of every sub-folder', async () => {
    mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(dir, 'one.txt'), 'x'.repeat(100));
    writeFileSync(path.join(dir, 'a', 'b', 'two.txt'), 'y'.repeat(50));
    await expect(folderSize(dir)).resolves.toBe(150);
  });

  it('is undefined for a folder that is not there', async () => {
    await expect(folderSize(path.join(dir, 'missing'))).resolves.toBeUndefined();
  });
});

describe('wslFolderSize', () => {
  it('reads the total du prints, in KiB', async () => {
    const asked: string[][] = [];
    const size = await wslFolderSize('Ubuntu', '/home/u/w', (program, args) => {
      asked.push([program, ...args]);
      return Promise.resolve('2048\t/home/u/w\n');
    });
    expect(size).toBe(2048 * 1024);
    expect(asked).toEqual([['wsl.exe', '-d', 'Ubuntu', '-e', 'du', '-sk', '/home/u/w']]);
  });

  it('is undefined when du prints nothing', async () => {
    await expect(
      wslFolderSize('Ubuntu', '/x', () => Promise.resolve(undefined)),
    ).resolves.toBeUndefined();
  });
});
