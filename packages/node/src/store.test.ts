import { mkdtempSync, promises as fsp, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { HOST, projectsSpec, type Project } from '@dranops/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { nodeAtomicWriteOps, writeFileAtomic, type AtomicWriteOps } from './atomic-write.js';
import { resolveDataDir } from './data-dir.js';
import { FileStore } from './file-store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops-test-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const project: Project = {
  id: 'p1',
  key: 'APP',
  name: 'project-a',
  environment: HOST,
  path: path.join('work', 'project-a'),
  createdAt: '2026-01-01T00:00:00.000Z',
};

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

const noSleep: Pick<AtomicWriteOps, 'sleep'> = { sleep: () => Promise.resolve() };

describe('resolveDataDir', () => {
  it('defaults to .dranops in the home folder', () => {
    expect(resolveDataDir({}, path.join('home', 'user'))).toBe(
      path.join('home', 'user', '.dranops'),
    );
  });

  it('honours DRANOPS_DATA_DIR, resolved to an absolute path', () => {
    expect(resolveDataDir({ DRANOPS_DATA_DIR: 'data' }, 'ignored')).toBe(path.resolve('data'));
  });

  it('ignores a blank DRANOPS_DATA_DIR', () => {
    expect(resolveDataDir({ DRANOPS_DATA_DIR: '  ' }, 'h')).toBe(path.join('h', '.dranops'));
  });
});

describe('FileStore', () => {
  it('reads a missing collection as empty', async () => {
    await expect(new FileStore(dir).load(projectsSpec)).resolves.toEqual({ ok: true, value: [] });
  });

  it('round-trips a collection and creates the folder', async () => {
    const store = new FileStore(path.join(dir, 'nested'));
    await store.save(projectsSpec, [project]);
    await expect(store.load(projectsSpec)).resolves.toEqual({ ok: true, value: [project] });
  });

  it('reports a corrupt file instead of treating it as empty', async () => {
    const store = new FileStore(dir);
    await fsp.writeFile(store.pathOf(projectsSpec), '{ not json');
    await expect(store.load(projectsSpec)).resolves.toEqual({
      ok: false,
      error: 'projects: not valid JSON',
    });
  });
});

describe('writeFileAtomic', () => {
  it('leaves the old content and no temporary file when the write fails', async () => {
    const file = path.join(dir, 'a.json');
    await fsp.writeFile(file, 'old');
    const ops: AtomicWriteOps = {
      ...nodeAtomicWriteOps,
      writeDurably: () => Promise.reject(errno('ENOSPC')),
    };
    await expect(writeFileAtomic(file, 'new', { ops })).rejects.toThrow('ENOSPC');
    await expect(fsp.readFile(file, 'utf8')).resolves.toBe('old');
    expect(readdirSync(dir)).toEqual(['a.json']);
  });

  it('retries a rename refused by a transient lock', async () => {
    const file = path.join(dir, 'a.json');
    let refusals = 2;
    const ops: AtomicWriteOps = {
      ...nodeAtomicWriteOps,
      ...noSleep,
      rename: (from, to) =>
        refusals-- > 0 ? Promise.reject(errno('EPERM')) : nodeAtomicWriteOps.rename(from, to),
    };
    await writeFileAtomic(file, 'new', { ops });
    await expect(fsp.readFile(file, 'utf8')).resolves.toBe('new');
  });

  it('gives up after the retries and cleans the temporary file', async () => {
    const file = path.join(dir, 'a.json');
    await fsp.writeFile(file, 'old');
    let attempts = 0;
    const ops: AtomicWriteOps = {
      ...nodeAtomicWriteOps,
      ...noSleep,
      rename: () => {
        attempts++;
        return Promise.reject(errno('EBUSY'));
      },
    };
    await expect(writeFileAtomic(file, 'new', { ops, retries: 3 })).rejects.toThrow('EBUSY');
    expect(attempts).toBe(4);
    expect(readdirSync(dir)).toEqual(['a.json']);
    await expect(fsp.readFile(file, 'utf8')).resolves.toBe('old');
  });

  it('does not retry a permanent error', async () => {
    let attempts = 0;
    const ops: AtomicWriteOps = {
      ...nodeAtomicWriteOps,
      ...noSleep,
      rename: () => {
        attempts++;
        return Promise.reject(errno('ENOENT'));
      },
    };
    await expect(writeFileAtomic(path.join(dir, 'a.json'), 'x', { ops })).rejects.toThrow();
    expect(attempts).toBe(1);
  });
});

describe('FileStore.update', () => {
  const named = (id: string, key: string): Project => ({ ...project, id, key });

  it('keeps the changes of writers that overlap', async () => {
    const store = new FileStore(dir);
    const add = (n: number) =>
      store.update(projectsSpec, async (items) => {
        // Give the other writers time to interleave if nothing stopped them.
        await new Promise((resolve) => setTimeout(resolve, 3));
        return [...items, named(`p${String(n)}`, `K${'ABCDEFGHIJ'.charAt(n)}`)];
      });
    await Promise.all(Array.from({ length: 10 }, (_, n) => add(n)));
    const loaded = await store.load(projectsSpec);
    expect(loaded.ok && loaded.value.map((p) => p.id).sort()).toEqual(
      Array.from({ length: 10 }, (_, n) => `p${String(n)}`),
    );
    expect(readdirSync(dir)).toEqual(['projects.json']);
  });

  it('writes nothing when the change throws, and releases the lock', async () => {
    const store = new FileStore(dir);
    await store.save(projectsSpec, [project]);
    await expect(
      store.update(projectsSpec, () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    await expect(store.load(projectsSpec)).resolves.toEqual({ ok: true, value: [project] });
    expect(readdirSync(dir)).toEqual(['projects.json']);
  });

  it('does not rewrite the file when nothing changed', async () => {
    const store = new FileStore(dir);
    await store.save(projectsSpec, [project]);
    const before = (await fsp.stat(store.pathOf(projectsSpec))).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.update(projectsSpec, (items) => items);
    expect((await fsp.stat(store.pathOf(projectsSpec))).mtimeMs).toBe(before);
  });

  it('reports a corrupt file and leaves it as it is', async () => {
    const store = new FileStore(dir);
    await fsp.writeFile(store.pathOf(projectsSpec), '{ not json');
    await expect(store.update(projectsSpec, () => [])).resolves.toEqual({
      ok: false,
      error: 'projects: not valid JSON',
    });
    expect(await fsp.readFile(store.pathOf(projectsSpec), 'utf8')).toBe('{ not json');
  });
});
