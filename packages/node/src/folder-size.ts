import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { execRunner, type Runner } from './git.js';

/**
 * Bytes of the files under a folder, links not followed; undefined when the folder
 * cannot be read. Walks the whole tree: meant for a listing on request.
 */
export async function folderSize(folder: string): Promise<number | undefined> {
  const top = await fsp.lstat(folder).catch(() => undefined);
  if (!top?.isDirectory()) return undefined;
  let total = 0;
  const pending = [folder];
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile()) total += (await fsp.lstat(full).catch(() => undefined))?.size ?? 0;
    }
  }
  return total;
}

/** The same inside a distribution, with `du`; undefined when it cannot be measured. */
export async function wslFolderSize(
  distro: string,
  folder: string,
  run: Runner = execRunner,
): Promise<number | undefined> {
  // du exits with an error on an unreadable sub-folder but still prints the total.
  const out = await run('wsl.exe', ['-d', distro, '-e', 'du', '-sk', folder], {
    acceptFailure: true,
  });
  const kib = /^(\d+)\s/.exec(out ?? '')?.[1];
  return kib === undefined ? undefined : Number(kib) * 1024;
}
