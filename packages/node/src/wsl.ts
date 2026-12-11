import type { ProcessRef, ProcessTable } from '@dranops/core';

import { execRunner, type Runner } from './git.js';
import { parseProcStat } from './processes.js';

/** Names printed by `wsl.exe --list --quiet`: UTF-16 text, one per line, possibly a BOM. */
export function parseDistroList(out: string): string[] {
  return out
    .replace(/[\uFEFF\0]/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !/\s/.test(l));
}

/**
 * Running WSL distributions, never starting one. `--quiet` prints names only:
 * the rest of wsl.exe's output is localised and must not be parsed.
 */
export async function runningDistros(run: Runner = execRunner): Promise<string[]> {
  // With none running, wsl.exe exits with an error code: that is an empty list.
  const out = await run('wsl.exe', ['--list', '--running', '--quiet'], {
    encoding: 'utf16le',
    acceptFailure: true,
  });
  return out === undefined ? [] : parseDistroList(out);
}

/** The Linux home folder of the default user of a running distribution. */
export async function wslHome(
  distro: string,
  run: Runner = execRunner,
): Promise<string | undefined> {
  const out = await run('wsl.exe', ['-d', distro, '-e', 'sh', '-c', 'printf %s "$HOME"']);
  const home = out?.trim();
  return home?.startsWith('/') ? home : undefined;
}

// Prints "<pid> <content of /proc/<pid>/stat>" for each pid that exists.
const PROC_SCRIPT =
  'for p in "$@"; do [ -r /proc/$p/stat ] && printf "%s %s\\n" "$p" "$(cat /proc/$p/stat)"; done; true';

/** `<pid> <stat line>` output → start time per existing pid. */
export function parseProcLines(out: string): Map<number, bigint | undefined> {
  const found = new Map<number, bigint | undefined>();
  for (const line of out.split(/\r?\n/)) {
    const match = /^(\d+) (.*)$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    found.set(Number(match[1]), parseProcStat(match[2]));
  }
  return found;
}

/**
 * Linux processes of a distribution: one wsl.exe call per check, for all pids.
 * When the call fails, every answer is `unknown`.
 */
export function wslProcesses(distro: string, run: Runner = execRunner): ProcessTable {
  return {
    async check(refs: readonly ProcessRef[]) {
      const pids = [...new Set(refs.map((r) => r.pid).filter((p) => Number.isInteger(p) && p > 0))];
      if (pids.length === 0) return refs.map(() => false);
      const out = await run('wsl.exe', [
        '-d',
        distro,
        '-e',
        'sh',
        '-c',
        PROC_SCRIPT,
        'sh',
        ...pids.map(String),
      ]);
      if (out === undefined) return refs.map(() => 'unknown' as const);
      const found = parseProcLines(out);
      return refs.map((r) => {
        if (!found.has(r.pid)) return false;
        const actual = found.get(r.pid);
        return r.start === undefined || actual === undefined ? true : actual === r.start;
      });
    },
  };
}
