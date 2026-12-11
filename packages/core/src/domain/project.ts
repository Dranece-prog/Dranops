import type { Environment } from './environment.js';

export interface Project {
  readonly id: string;
  /** Short upper-case key used in local ticket ids (`KEY-12`). */
  readonly key: string;
  readonly name: string;
  readonly environment: Environment;
  /** Path in the environment's native form (`C:\...` on the host, `/home/...` in WSL). */
  readonly path: string;
  readonly baseBranch?: string;
  readonly createdAt: string;
}

export const PROJECT_KEY_PATTERN = /^[A-Z]{2,10}$/;

/**
 * Derive a ticket key from a project name: its letters, upper-cased, at most six.
 * Returns undefined when the name has fewer than two letters; the caller then asks
 * for an explicit key.
 */
export function deriveProjectKey(name: string): string | undefined {
  const letters = name
    .normalize('NFD')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  return letters.length >= 2 ? letters.slice(0, 6) : undefined;
}

/** Make a key unique among existing ones by appending letters (`APP`, `APPB`, `APPC`...). */
export function uniqueProjectKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (const suffix of 'BCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const candidate = `${base.slice(0, 9)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`No free project key derived from ${base}`);
}
