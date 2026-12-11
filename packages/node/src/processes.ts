import { promises as fsp } from 'node:fs';

import type { ProcessRef, ProcessTable } from '@dranops/core';

import { execRunner, type Runner } from './git.js';

/** Start times of the given pids that could be read; missing pids are left out. */
export type StartTimes = (pids: readonly number[]) => Promise<Map<number, bigint>>;

/** Whether a pid exists at all: signal 0 checks without affecting the process. */
export function pidExists(pid: number): boolean | 'unknown' {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM: it exists but belongs to someone else.
    if (code === 'EPERM') return true;
    return code === 'ESRCH' ? false : 'unknown';
  }
}

/**
 * A process table that checks existence, then compares start times to catch a
 * reused pid. Start times never change while a process lives, so they are read
 * once per pid and forgotten when the pid disappears. When a start time cannot
 * be read, existence alone decides.
 */
export function processTable(
  exists: (pids: readonly number[]) => Promise<(boolean | 'unknown')[]>,
  startTimes: StartTimes | undefined,
): ProcessTable {
  const known = new Map<number, bigint>();
  return {
    async check(refs: readonly ProcessRef[]) {
      const states = await exists(refs.map((r) => r.pid));
      refs.forEach((r, i) => {
        if (states[i] === false) known.delete(r.pid);
      });
      const missing = [
        ...new Set(
          refs
            .filter((r, i) => states[i] === true && r.start !== undefined && !known.has(r.pid))
            .map((r) => r.pid),
        ),
      ];
      if (startTimes && missing.length > 0) {
        const read = await startTimes(missing).catch(() => new Map<number, bigint>());
        for (const [pid, start] of read) known.set(pid, start);
      }
      return refs.map((r, i) => {
        const state = states[i] ?? 'unknown';
        if (state !== true || r.start === undefined) return state;
        const actual = known.get(r.pid);
        return actual === undefined ? true : actual === r.start;
      });
    },
  };
}

/** Linux `/proc/<pid>/stat` text → start time in clock ticks (field 22). */
export function parseProcStat(text: string): bigint | undefined {
  // Field 2 (the command name) may hold spaces and parentheses: split after the last ')'.
  const rest = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const field = rest[19]; // field 22, counted from field 3
  return field !== undefined && /^\d+$/.test(field) ? BigInt(field) : undefined;
}

const linuxStartTimes: StartTimes = async (pids) => {
  const found = new Map<number, bigint>();
  for (const pid of pids) {
    const text = await fsp.readFile(`/proc/${String(pid)}/stat`, 'utf8').catch(() => '');
    const start = parseProcStat(text);
    if (start !== undefined) found.set(pid, start);
  }
  return found;
};

/** Parses `<pid> <start>` lines; anything else is ignored. */
export function parseStartLines(out: string): Map<number, bigint> {
  const found = new Map<number, bigint>();
  for (const line of out.split(/\r?\n/)) {
    const match = /^(\d+) (\d+)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      found.set(Number(match[1]), BigInt(match[2]));
    }
  }
  return found;
}

/** Windows creation times (100 ns steps since 1601), one PowerShell call for all pids. */
export function windowsStartTimes(run: Runner = execRunner): StartTimes {
  return async (pids) => {
    const list = pids.filter((p) => Number.isInteger(p) && p > 0).join(',');
    if (list === '') return new Map();
    const script =
      `Get-Process -Id ${list} -ErrorAction SilentlyContinue | ForEach-Object { $p = $_; ` +
      `try { '{0} {1}' -f $p.Id, $p.StartTime.ToFileTimeUtc() } catch {} }`;
    // Exit code is 1 when a pid is gone; the lines printed for the others still count.
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      acceptFailure: true,
      // A cold PowerShell can take seconds; past this, existence alone decides.
      timeoutMs: 15_000,
    });
    return parseStartLines(out ?? '');
  };
}

/** Processes of the machine Dranops runs on. */
export function hostProcesses(platform: NodeJS.Platform = process.platform): ProcessTable {
  const startTimes =
    platform === 'win32' ? windowsStartTimes() : platform === 'linux' ? linuxStartTimes : undefined;
  return processTable((pids) => Promise.resolve(pids.map(pidExists)), startTimes);
}
