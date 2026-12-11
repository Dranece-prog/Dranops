import {
  decodeCollection,
  encodeCollection,
  ok,
  type CollectionSpec,
  type Result,
  type SessionFacts,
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
  /** Sessions the fake adapter reports; replace to simulate change. */
  sessions: SessionFacts[];
  /** Number of sleeps so far (one per watch refresh). */
  readonly sleeps: () => number;
}

export interface TestSetup {
  /** Existing folders (absolute). */
  readonly folders?: readonly string[];
  /** Folder → repository root. */
  readonly repos?: Readonly<Record<string, string>>;
  /** Repository root → base branch. */
  readonly branches?: Readonly<Record<string, string>>;
  readonly sessions?: SessionFacts[];
  /** Watch loops stop after this many refreshes. */
  readonly watchRefreshes?: number;
}

/** A context made of fakes, with a fixed clock at 2026-01-01T00:00:00Z. */
export function testContext({
  folders = [],
  repos = {},
  branches = {},
  sessions = [],
  watchRefreshes = 1,
}: TestSetup = {}): TestContext {
  const lines: string[] = [];
  const errors: string[] = [];
  let ids = 0;
  let sleeps = 0;
  const git: Git = {
    root: (dir) => Promise.resolve(repos[dir]),
    baseBranch: (root) => Promise.resolve(branches[root]),
  };
  const ctx: TestContext = {
    lines,
    errors,
    sessions,
    sleeps: () => sleeps,
    io: { out: (l) => lines.push(l), err: (l) => errors.push(l) },
    store: new MemoryStore(),
    git,
    now: () => '2026-01-01T00:00:00.000Z',
    newId: () => `id-${String(++ids)}`,
    cwd: '/work',
    rules: { caseInsensitive: false },
    existingFolder: (p) => Promise.resolve(folders.includes(p) ? p : undefined),
    agent: {
      // Like the real adapter: ended sessions only when asked for.
      snapshot: (options) =>
        Promise.resolve(
          ctx.sessions.filter((f) => options?.endedSince !== undefined || f.alive !== false),
        ),
    },
    sleep: () => {
      sleeps++;
      return Promise.resolve();
    },
    stopRequested: () => sleeps >= watchRefreshes,
  };
  return ctx;
}
