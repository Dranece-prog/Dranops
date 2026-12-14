// The run log: one JSON line per finished job in `<data>/runs.jsonl`.

import { promises as fsp } from 'node:fs';
import path from 'node:path';

export async function appendRunLog(dataDir: string, entry: unknown): Promise<void> {
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.appendFile(path.join(dataDir, 'runs.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8');
}
