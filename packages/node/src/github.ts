// GitHub CLI (`gh`), run where it is logged in: on this machine first, then,
// for a project inside a WSL distribution, in that distribution. `gh` is
// always given `--repo`, so it never needs to see the project's folder.

import path from 'node:path';

import { fail, ok, type Result } from '@dranops/core';

import { findAgentExecutable, hostLookup, type ExecutableLookup } from './executable.js';
import { execRunner, type Runner } from './git.js';

const GH_TIMEOUT_MS = 60_000;

/**
 * Where installers put `gh` when it is not on the PATH a program started from
 * the desktop gets: a user-scope install on Windows, Homebrew on macOS.
 */
export function knownGhPlaces(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  if (platform === 'win32') {
    const places: string[] = [];
    for (const base of [env.ProgramFiles, env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Programs`]) {
      if (base) places.push(path.win32.join(base, 'GitHub CLI', 'gh.exe'));
    }
    return places;
  }
  if (platform === 'darwin') return ['/opt/homebrew/bin/gh', '/usr/local/bin/gh'];
  return ['/usr/local/bin/gh', '/usr/bin/gh'];
}

/** `gh` on this machine: on the PATH, else where installers put it. */
export async function findHostGh(
  lookup: ExecutableLookup = hostLookup(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | undefined> {
  const onPath = await findAgentExecutable('gh', [], lookup);
  if (onPath !== undefined) return onPath;
  for (const place of knownGhPlaces(lookup.platform, env)) {
    if (await lookup.isFile(place)) return place;
  }
  return undefined;
}

/** One place `gh` may run. */
export interface GhSide {
  /** Said in messages: `Windows`, or the distribution's name. */
  readonly name: string;
  run(args: readonly string[]): Promise<Result<string>>;
}

const firstLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '') ?? '';

function sideRunning(
  name: string,
  run: Runner,
  program: () => Promise<string | undefined>,
  prefix: readonly string[],
): GhSide {
  return {
    name,
    async run(args) {
      const found = await program();
      if (found === undefined) return fail(`${name}: gh was not found`);
      let why = '';
      const out = await run(found, [...prefix, ...args], {
        timeoutMs: GH_TIMEOUT_MS,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
        onError: (stderr) => {
          why = stderr;
        },
      });
      return out === undefined ? fail(`${name}: ${firstLine(why) || 'gh failed'}`) : ok(out);
    },
  };
}

/** `gh` on this machine. */
export function hostGhSide(
  run: Runner = execRunner,
  find: () => Promise<string | undefined> = () => findHostGh(),
): GhSide {
  let found: Promise<string | undefined> | undefined;
  return sideRunning(
    process.platform === 'win32' ? 'Windows' : 'this machine',
    run,
    () => {
      found ??= find();
      return found;
    },
    [],
  );
}

/** `gh` inside a distribution, found on its default PATH. */
export function wslGhSide(distro: string, run: Runner = execRunner): GhSide {
  return sideRunning(distro, run, () => Promise.resolve('wsl.exe'), ['-d', distro, '-e', 'gh']);
}

/**
 * Runs `gh` on the first side where it works. When every side fails, the
 * reasons of all of them are given, so "not logged in" is never "no issues".
 */
export async function runGh(
  sides: readonly GhSide[],
  args: readonly string[],
): Promise<Result<{ readonly out: string; readonly side: string }>> {
  const reasons: string[] = [];
  for (const side of sides) {
    const result = await side.run(args);
    if (result.ok) return ok({ out: result.value, side: side.name });
    reasons.push(result.error);
  }
  return fail(`gh failed. ${reasons.join('; ')}`);
}
