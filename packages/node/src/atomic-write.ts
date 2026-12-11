import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

/** The file operations an atomic write needs; replaceable in tests. */
export interface AtomicWriteOps {
  writeDurably(file: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(file: string): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export const nodeAtomicWriteOps: AtomicWriteOps = {
  async writeDurably(file, data) {
    const handle = await fsp.open(file, 'wx');
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  rename: (from, to) => fsp.rename(from, to),
  remove: (file) => fsp.rm(file, { force: true }),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// On Windows, a reader (antivirus, indexer, another Dranops process) can briefly
// lock the target; these codes are worth retrying.
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);

function isTransient(error: unknown): boolean {
  return error instanceof Error && TRANSIENT.has((error as NodeJS.ErrnoException).code ?? '');
}

export interface AtomicWriteOptions {
  readonly ops?: AtomicWriteOps;
  readonly retries?: number;
  readonly delayMs?: number;
}

/**
 * Write `data` to `file` so that readers see either the old or the new content,
 * never a partial one: write a temporary file in the same folder, then rename it.
 */
export async function writeFileAtomic(
  file: string,
  data: string,
  { ops = nodeAtomicWriteOps, retries = 5, delayMs = 20 }: AtomicWriteOptions = {},
): Promise<void> {
  const temp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    await ops.writeDurably(temp, data);
    for (let attempt = 0; ; attempt++) {
      try {
        await ops.rename(temp, file);
        return;
      } catch (error) {
        if (!isTransient(error) || attempt >= retries) throw error;
        await ops.sleep(delayMs * 2 ** attempt);
      }
    }
  } catch (error) {
    await ops.remove(temp).catch(() => undefined);
    throw error;
  }
}
