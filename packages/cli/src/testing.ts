import {
  decodeCollection,
  encodeCollection,
  ok,
  type CollectionSpec,
  type Result,
} from '@dranops/core';

import type { Context, Git, Store } from './context.js';

/** In-memory store that still goes through the real codec, so tests exercise it. */
export class MemoryStore implements Store {
  readonly files = new Map<string, string>();

  load<T>(spec: CollectionSpec<T>): Promise<Result<T[]>> {
    const text = this.files.get(spec.name);
    return Promise.resolve(text === undefined ? ok([]) : decodeCollection(spec, text));
  }

  save<T>(spec: CollectionSpec<T>, items: readonly T[]): Promise<void> {
    this.files.set(spec.name, encodeCollection(spec, items));
    return Promise.resolve();
  }
}

export interface TestContext extends Context {
  readonly lines: string[];
  readonly errors: string[];
  readonly store: MemoryStore;
}

/**
 * A context with fakes: `folders` lists existing folders (absolute), `repos` maps a
 * folder to its repository root, `branches` maps a root to its base branch.
 */
export interface TestSetup {
  readonly folders?: readonly string[];
  readonly repos?: Readonly<Record<string, string>>;
  readonly branches?: Readonly<Record<string, string>>;
}

export function testContext({
  folders = [],
  repos = {},
  branches = {},
}: TestSetup = {}): TestContext {
  const lines: string[] = [];
  const errors: string[] = [];
  let ids = 0;
  const git: Git = {
    root: (dir) => Promise.resolve(repos[dir]),
    baseBranch: (root) => Promise.resolve(branches[root]),
  };
  return {
    lines,
    errors,
    io: { out: (l) => lines.push(l), err: (l) => errors.push(l) },
    store: new MemoryStore(),
    git,
    now: () => '2026-01-01T00:00:00.000Z',
    newId: () => `id-${String(++ids)}`,
    cwd: '/work',
    rules: { caseInsensitive: false },
    existingFolder: (p) => Promise.resolve(folders.includes(p) ? p : undefined),
  };
}
