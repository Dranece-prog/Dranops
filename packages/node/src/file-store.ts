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

/** Collections stored as one JSON file each in the data directory. */
export class FileStore {
  constructor(
    readonly dir: string,
    private readonly writeOptions: AtomicWriteOptions = {},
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

  async save<T>(spec: CollectionSpec<T>, items: readonly T[]): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true });
    await writeFileAtomic(this.pathOf(spec), encodeCollection(spec, items), this.writeOptions);
  }
}
