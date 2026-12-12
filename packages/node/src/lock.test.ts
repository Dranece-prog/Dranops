import { mkdtempSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LockTimeoutError, nodeLockOps, withLock, type LockOps } from './lock.js';

let dir: string;
let lock: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops-lock-'));
  lock = path.join(dir, 'items.lock');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const owner = (pid: number, at: number) => JSON.stringify({ pid, at, token: 'other' });

describe('withLock', () => {
  it('never lets two holders run at the same time', async () => {
    let inside = 0;
    let most = 0;
    let counter = 0;
    const work = async () => {
      most = Math.max(most, ++inside);
      const read = counter;
      await pause(2);
      counter = read + 1;
      inside--;
    };
    await Promise.all(Array.from({ length: 20 }, () => withLock(lock, work)));
    expect([most, counter]).toEqual([1, 20]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('releases the lock when the work fails', async () => {
    await expect(withLock(lock, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(existsSync(lock)).toBe(false);
  });

  it('takes over a lock left by a dead process', async () => {
    writeFileSync(lock, owner(999_999, Date.now()));
    const ops: LockOps = { ...nodeLockOps, isAlive: () => false };
    expect(await withLock(lock, () => Promise.resolve('done'), { ops })).toBe('done');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('takes over a lock too old to be held, even if its process id is in use', async () => {
    writeFileSync(lock, owner(process.pid, Date.now() - 60_000));
    expect(await withLock(lock, () => Promise.resolve('done'))).toBe('done');
  });

  it('waits for a live owner, then says who holds the data', async () => {
    writeFileSync(lock, owner(process.pid, Date.now()));
    const waiting = withLock(lock, () => Promise.resolve('never'), { waitMs: 80 });
    await expect(waiting).rejects.toThrow(LockTimeoutError);
    await expect(withLock(lock, () => Promise.resolve('never'), { waitMs: 0 })).rejects.toThrow(
      `in use by process ${String(process.pid)}`,
    );
    // The owner's lock is untouched.
    expect(existsSync(lock)).toBe(true);
  });

  it('gets the lock once a live owner releases it', async () => {
    writeFileSync(lock, owner(process.pid, Date.now()));
    setTimeout(() => {
      rmSync(lock);
    }, 40);
    expect(await withLock(lock, () => Promise.resolve('after'), { waitMs: 2000 })).toBe('after');
  });

  it('retries when the lock file is being deleted (EPERM on Windows)', async () => {
    let failures = 2;
    const ops: LockOps = {
      ...nodeLockOps,
      createExclusive: (file, content) => {
        if (failures-- > 0) {
          return Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
        }
        return nodeLockOps.createExclusive(file, content);
      },
    };
    expect(await withLock(lock, () => Promise.resolve('done'), { ops })).toBe('done');
  });

  it('does not hide an error that is not about the lock being held', async () => {
    const missing = path.join(dir, 'no-such-folder', 'x.lock');
    await expect(withLock(missing, () => Promise.resolve(1))).rejects.toThrow(/ENOENT/);
  });

  it('does not remove a lock that was taken over while it worked', async () => {
    await withLock(lock, () => {
      writeFileSync(lock, owner(process.pid, Date.now()));
      return Promise.resolve();
    });
    expect(existsSync(lock)).toBe(true);
  });
});
