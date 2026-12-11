import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { parseEvents, type HookEvent } from '@dranops/core';

const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Hook events of a session; none when Dranops did not start it. */
export async function readSessionEvents(dataDir: string, sessionId: string): Promise<HookEvent[]> {
  if (!SAFE_ID.test(sessionId)) return [];
  const file = path.join(dataDir, 'events', `${sessionId}.jsonl`);
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  return parseEvents(text);
}

/** Removes event and status files nothing has written for `maxAgeMs`. */
export async function removeOldSessionFiles(
  dataDir: string,
  nowMs: number,
  maxAgeMs: number,
): Promise<void> {
  for (const folder of ['events', 'status']) {
    const dir = path.join(dataDir, folder);
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      const file = path.join(dir, name);
      const stat = await fsp.stat(file).catch(() => undefined);
      if (stat?.isFile() === true && nowMs - stat.mtimeMs > maxAgeMs) {
        // Another Dranops may have removed it first.
        await fsp.rm(file, { force: true }).catch(() => undefined);
      }
    }
  }
}
