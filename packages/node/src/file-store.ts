import { promises as fsp } from 'node:fs';
import path from 'node:path';

import {
  decodeCollection,
  encodeCollection,
  ok,
  type CollectionSpec,
  type Result,
} from '@dranops/core';

import { writeFileAtomic, type AtomicWriteOptions } from './atomic-write.js';
import { withLock, type LockOptions } from './lock.js';

/** Collections stored as one JSON file each in the data directory. */
export class FileStore {
  constructor(
    readonly dir: string,
    private readonly writeOptions: AtomicWriteOptions = {},
    private readonly lockOptions: LockOptions = {},
  ) {}

  pathOf(spec: CollectionSpec<unknown>): string {
    return path.join(this.dir, `${spec.name}.json`);
  }

  /** A missing file is an empty collection; anything unreadable is an error with a reason. */
  async load<T>(spec: CollectionSpec<T>): Promise<Result<T[]>> {
    let text: string;
    try {
      text = await fsp.readFile(this.pathOf(spec), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ok([]);
      throw error;
    }
    return decodeCollection(spec, text);
  }

  /**
   * Reads a collection, lets `change` decide its new content and writes it, all
   * under the collection's lock: no other process can change it in between.
   * `change` must be quick; returning the items it was given writes nothing, and
   * throwing leaves the collection as it was.
   */
  async update<T>(
    spec: CollectionSpec<T>,
    change: (items: T[]) => readonly T[] | Promise<readonly T[]>,
  ): Promise<Result<readonly T[]>> {
    await fsp.mkdir(this.dir, { recursive: true });
    return withLock(
      path.join(this.dir, `${spec.name}.lock`),
      async () => {
        const loaded = await this.load(spec);
        if (!loaded.ok) return loaded;
        const next = await change(loaded.value);
        if (next !== loaded.value) await this.save(spec, next);
        return ok(next);
      },
      this.lockOptions,
    );
  }

  /** Overwrites a collection without reading it: for a first write or a test. */
  async save<T>(spec: CollectionSpec<T>, items: readonly T[]): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true });
    await writeFileAtomic(this.pathOf(spec), encodeCollection(spec, items), this.writeOptions);
  }
}
