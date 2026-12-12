import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';

/** What the lock needs from the system; replaceable in tests. */
export interface LockOps {
  /** Creates the file with this content; fails with EEXIST when it exists. */
  createExclusive(file: string, content: string): Promise<void>;
  read(file: string): Promise<string | undefined>;
  rename(from: string, to: string): Promise<void>;
  /** Hard link, failing with EEXIST when `to` exists: puts a file back without overwriting. */
  link(from: string, to: string): Promise<void>;
  remove(file: string): Promise<void>;
  isAlive(pid: number): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const nodeLockOps: LockOps = {
  createExclusive: (file, content) => fsp.writeFile(file, content, { flag: 'wx' }),
  read: (file) => fsp.readFile(file, 'utf8').catch(() => undefined),
  rename: (from, to) => fsp.rename(from, to),
  link: (from, to) => fsp.link(from, to),
  remove: (file) => fsp.rm(file, { force: true }),
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // EPERM: it exists but belongs to someone else.
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface LockOptions {
  readonly ops?: LockOps;
  /** How long to wait for a live owner before giving up. */
  readonly waitMs?: number;
  /** A lock older than this was left behind, even if its process id is in use again. */
  readonly staleMs?: number;
  readonly pid?: number;
}

interface Owner {
  readonly pid: number;
  readonly at: number;
  readonly token: string;
}

function parseOwner(text: string | undefined): Owner | undefined {
  if (text === undefined) return undefined;
  try {
    const value = JSON.parse(text) as Partial<Owner>;
    return typeof value.pid === 'number' &&
      typeof value.at === 'number' &&
      typeof value.token === 'string'
      ? { pid: value.pid, at: value.at, token: value.token }
      : undefined;
  } catch {
    return undefined;
  }
}

const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

// On Windows, creating a file that is being deleted fails with EPERM (or EACCES,
// EBUSY), not EEXIST: the lock is changing hands, which is one more reason to wait.
const BUSY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY']);

/** Raised when a live owner kept the lock for the whole wait. */
export class LockTimeoutError extends Error {}

/**
 * Runs `work` while holding `lockFile`, so that two processes never interleave a
 * read-modify-write. The holder must be quick: a lock is never held across a
 * launch or a wait. A lock whose owner is dead, or that is older than `staleMs`,
 * is taken over; a live owner is waited for at most `waitMs`.
 */
export async function withLock<T>(
  lockFile: string,
  work: () => Promise<T>,
  { ops = nodeLockOps, waitMs = 5000, staleMs = 30_000, pid = process.pid }: LockOptions = {},
): Promise<T> {
  const token = randomBytes(8).toString('hex');
  const started = ops.now();
  for (let attempt = 0; ; attempt++) {
    try {
      await ops.createExclusive(lockFile, JSON.stringify({ pid, at: ops.now(), token }));
      break;
    } catch (error) {
      if (!BUSY.has(code(error) ?? '')) throw error;
    }
    const text = await ops.read(lockFile);
    const owner = parseOwner(text);
    // An unreadable lock is one being written, or garbage: only its age can tell.
    const stale =
      owner !== undefined && (!ops.isAlive(owner.pid) || ops.now() - owner.at > staleMs);
    if (stale) {
      await takeOver(lockFile, owner, token, ops);
      continue;
    }
    if (ops.now() - started >= waitMs) {
      const who = owner ? `process ${String(owner.pid)}` : 'another process';
      throw new LockTimeoutError(
        `The Dranops data is in use by ${who} (lock ${lockFile}). Try again; if no Dranops is running, delete that file.`,
      );
    }
    await ops.sleep(Math.min(10 * 2 ** attempt, 100));
  }
  try {
    return await work();
  } finally {
    // Only our own lock: it may have been taken over if we were too slow.
    if (parseOwner(await ops.read(lockFile))?.token === token) await ops.remove(lockFile);
  }
}

/**
 * Moves a stale lock aside. Another waiter may have replaced it meanwhile: what
 * was moved is checked, and a lock that is not the stale one is put back.
 */
async function takeOver(lockFile: string, stale: Owner, token: string, ops: LockOps) {
  const aside = `${lockFile}.${token}.stale`;
  try {
    await ops.rename(lockFile, aside);
  } catch {
    return; // Already taken over by someone else.
  }
  const moved = parseOwner(await ops.read(aside));
  if (moved !== undefined && moved.token !== stale.token) {
    await ops.link(aside, lockFile).catch(() => undefined);
  }
  await ops.remove(aside);
}
