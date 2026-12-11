import { promises as fsp } from 'node:fs';

const NEWLINE = 0x0a;

/**
 * Split bytes into complete lines. Bytes after the last newline are not consumed:
 * they belong to a line still being written and are read again next time, which
 * also keeps multi-byte characters whole.
 */
export function completeLines(bytes: Uint8Array): { lines: string[]; consumed: number } {
  const last = bytes.lastIndexOf(NEWLINE);
  if (last < 0) return { lines: [], consumed: 0 };
  const text = new TextDecoder().decode(bytes.subarray(0, last));
  return { lines: text.split('\n'), consumed: last + 1 };
}

export interface AppendedRecords {
  readonly records: unknown[];
  /** Where the next read starts. */
  readonly offset: number;
  /** The file is shorter than the previous offset: it was replaced; state must restart. */
  readonly reset: boolean;
  /** Lines that were not valid JSON. */
  readonly skipped: number;
  readonly mtimeMs: number;
}

/** Read the JSON lines appended to `file` since `offset`. A missing file reads as empty. */
export async function readAppended(file: string, offset: number): Promise<AppendedRecords> {
  let handle: fsp.FileHandle;
  try {
    handle = await fsp.open(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { records: [], offset: 0, reset: offset > 0, skipped: 0, mtimeMs: 0 };
    }
    throw error;
  }
  try {
    const { size, mtimeMs } = await handle.stat();
    const reset = size < offset;
    const start = reset ? 0 : offset;
    if (size === start) return { records: [], offset: start, reset, skipped: 0, mtimeMs };
    const buffer = new Uint8Array(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    const { lines, consumed } = completeLines(buffer.subarray(0, bytesRead));
    const records: unknown[] = [];
    let skipped = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      try {
        records.push(JSON.parse(trimmed));
      } catch {
        skipped++;
      }
    }
    return { records, offset: start + consumed, reset, skipped, mtimeMs };
  } finally {
    await handle.close();
  }
}
