import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { writeFileAtomic } from './atomic-write.js';

import {
  parseCostLedger,
  parseEvents,
  parseStatusFile,
  type CostLedger,
  type HookEvent,
  type StatusFile,
} from '@dranops/core';

const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Hook events of a session; none when Dranops did not start it. */
export async function readSessionEvents(dataDir: string, sessionId: string): Promise<HookEvent[]> {
  if (!SAFE_ID.test(sessionId)) return [];
  const file = path.join(dataDir, 'events', `${sessionId}.jsonl`);
  const text = await fsp.readFile(file, 'utf8').catch(() => '');
  return parseEvents(text);
}

/** Cost, context and quota figures of a session; none when Dranops did not start it. */
export async function readSessionStatus(
  dataDir: string,
  sessionId: string,
): Promise<StatusFile | undefined> {
  if (!SAFE_ID.test(sessionId)) return undefined;
  const text = await fsp
    .readFile(path.join(dataDir, 'status', `${sessionId}.json`), 'utf8')
    .catch(() => '');
  return parseStatusFile(text);
}

/** Keeps figures where the status line keeps them: the quota probe's. */
export async function writeStatusFile(dataDir: string, file: StatusFile): Promise<void> {
  if (!SAFE_ID.test(file.session)) throw new Error(`Not a session id: ${file.session}`);
  const folder = path.join(dataDir, 'status');
  await fsp.mkdir(folder, { recursive: true });
  await writeFileAtomic(path.join(folder, `${file.session}.json`), JSON.stringify(file));
}

/** The figures of every session that left a readable status file. */
export async function readAllStatus(dataDir: string): Promise<StatusFile[]> {
  const folder = path.join(dataDir, 'status');
  const names = await fsp.readdir(folder).catch(() => [] as string[]);
  const found: StatusFile[] = [];
  for (const name of names) {
    // Temporary files end in .tmp: a file being replaced is read as it was.
    if (!name.endsWith('.json')) continue;
    const text = await fsp.readFile(path.join(folder, name), 'utf8').catch(() => '');
    const file = parseStatusFile(text);
    if (file) found.push(file);
  }
  return found;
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

/** The cost ledgers the status line kept, one per session. */
export async function readCostLedgers(dataDir: string): Promise<CostLedger[]> {
  const folder = path.join(dataDir, 'costs');
  const names = await fsp.readdir(folder).catch(() => [] as string[]);
  const found: CostLedger[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const text = await fsp.readFile(path.join(folder, name), 'utf8').catch(() => '');
    const ledger = parseCostLedger(text);
    if (ledger) found.push(ledger);
  }
  return found;
}

/** Removes the cost ledgers nothing has written for `maxAgeMs`. */
export async function removeOldCostLedgers(
  dataDir: string,
  nowMs: number,
  maxAgeMs: number,
): Promise<void> {
  const dir = path.join(dataDir, 'costs');
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = await fsp.stat(file).catch(() => undefined);
    if (stat?.isFile() === true && nowMs - stat.mtimeMs > maxAgeMs) {
      await fsp.rm(file, { force: true }).catch(() => undefined);
    }
  }
}

/** The day a time falls in, `YYYY-MM-DD`, in this machine's time zone. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
