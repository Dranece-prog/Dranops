import { fail, ok, type Result } from '../result.js';

/** Upgrades the raw items of a collection from one version to the next. */
export type Migration = (items: unknown[]) => unknown[];

export interface CollectionSpec<T> {
  /** File name without extension, e.g. `projects`. */
  readonly name: string;
  /** Version written by this build. */
  readonly version: number;
  /** `migrations[n]` upgrades items from version n to n + 1. */
  readonly migrations: Readonly<Record<number, Migration>>;
  /** Validates one item after migration. */
  readonly validate: (item: unknown) => Result<T>;
}

interface StoredCollection {
  version: number;
  items: unknown[];
}

function isStoredCollection(value: unknown): value is StoredCollection {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return Number.isInteger(record.version) && Array.isArray(record.items);
}

export function encodeCollection<T>(spec: CollectionSpec<T>, items: readonly T[]): string {
  return `${JSON.stringify({ version: spec.version, items }, null, 2)}\n`;
}

/**
 * Parse, migrate and check a stored collection. A file from a newer build is
 * refused rather than guessed at, so it is never overwritten with less data.
 */
export function decodeCollection<T>(spec: CollectionSpec<T>, text: string): Result<T[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(`${spec.name}: not valid JSON`);
  }
  if (!isStoredCollection(parsed)) {
    return fail(`${spec.name}: expected an object with "version" and "items"`);
  }
  if (parsed.version > spec.version) {
    return fail(
      `${spec.name}: written by a newer Dranops (format ${String(parsed.version)}, ` +
        `this build reads up to ${String(spec.version)})`,
    );
  }
  let items = parsed.items;
  for (let v = parsed.version; v < spec.version; v++) {
    const migrate = spec.migrations[v];
    if (migrate === undefined) {
      return fail(`${spec.name}: no migration from format ${String(v)}`);
    }
    items = migrate(items);
  }
  const valid: T[] = [];
  for (const [index, item] of items.entries()) {
    const result = spec.validate(item);
    if (!result.ok) return fail(`${spec.name}: item ${String(index)}: ${result.error}`);
    valid.push(result.value);
  }
  return ok(valid);
}
