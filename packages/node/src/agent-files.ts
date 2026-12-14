// Agent definition files on disk: listed, created only where none exists, and
// replaced only while they still hold what was read.

import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { fail, ok, type Result } from '@dranops/core';

import { writeFileAtomic } from './atomic-write.js';

export interface TextFile {
  readonly file: string;
  readonly text: string;
}

/** The `.md` files under a folder and its sub-folders, sorted; none when it does not exist. */
export async function listMarkdownFiles(folder: string): Promise<TextFile[]> {
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
  const found: TextFile[] = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listMarkdownFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const text = await fsp.readFile(full, 'utf8').catch(() => undefined);
      if (text !== undefined) found.push({ file: full, text });
    }
  }
  return found;
}

/** Writes a new file, with its folders; refuses when the file exists. */
export async function createTextFile(file: string, text: string): Promise<Result<void>> {
  try {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
    return ok(undefined);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return fail(`${file} exists already.`);
    return fail(`Could not write ${file}: ${(error as Error).message}`);
  }
}

/** Replaces a file's text, only if it is still `before`. */
export async function replaceTextFile(
  file: string,
  before: string,
  text: string,
): Promise<Result<void>> {
  const now = await fsp.readFile(file, 'utf8').catch(() => undefined);
  if (now !== before)
    return fail(`${file} changed while it was being edited: nothing was written.`);
  try {
    await writeFileAtomic(file, text);
    return ok(undefined);
  } catch (error) {
    return fail(`Could not write ${file}: ${(error as Error).message}`);
  }
}
