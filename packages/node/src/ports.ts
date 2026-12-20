// Ports: whether one is open, and which processes listen on which, on Windows
// (netstat and the process list), on macOS (lsof), on Linux and in a
// distribution (ss). WSL forwards the
// ports of a distribution to Windows' 127.0.0.1, not to ::1, so a probe from
// Windows reaches either side there (docs/validation/v10.md).

import net from 'node:net';

import type { Listener } from '@dranops/core';

import { execRunner, type Runner } from './git.js';

export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
}

/** Whether something accepts a connection on the port, on 127.0.0.1. */
export function probePort(port: number, timeoutMs = 2000): Promise<'open' | 'closed'> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (state: 'open' | 'closed') => {
      socket.destroy();
      resolve(state);
    };
    socket.setTimeout(timeoutMs, () => {
      done('closed');
    });
    socket.on('connect', () => {
      done('open');
    });
    socket.on('error', () => {
      done('closed');
    });
  });
}

const portOf = (address: string): number | undefined => {
  const port = Number(address.slice(address.lastIndexOf(':') + 1));
  return Number.isInteger(port) && port > 0 ? port : undefined;
};

/** `netstat -ano -p tcp` and its IPv6 lines: listening ports and their pid. */
export function parseNetstat(text: string): { port: number; pid: number }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    if (fields[0] !== 'TCP' || fields[3] !== 'LISTENING') return [];
    const port = portOf(fields[1] ?? '');
    const pid = Number(fields[4]);
    return port !== undefined && Number.isInteger(pid) ? [{ port, pid }] : [];
  });
}

/** `ss -ltnpH`: listening ports of the user's processes, with their name. */
export function parseSs(text: string): { port: number; pid: number; name: string }[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    const port = portOf(fields[3] ?? '');
    if (port === undefined) return [];
    return [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)].map((m) => ({
      port,
      pid: Number(m[2]),
      name: m[1] ?? '',
    }));
  });
}

/** `lsof -nP -iTCP -sTCP:LISTEN -F pcn` (macOS): a `p` line per process, then its `n` addresses. */
export function parseLsof(text: string): { port: number; pid: number; name: string }[] {
  const found: { port: number; pid: number; name: string }[] = [];
  let pid: number | undefined;
  let name = '';
  for (const line of text.split(/\r?\n/)) {
    const value = line.slice(1);
    if (line.startsWith('p')) {
      pid = Number(value);
      name = '';
    } else if (line.startsWith('c')) {
      name = value;
    } else if (line.startsWith('n') && pid !== undefined && Number.isInteger(pid)) {
      const port = portOf(value);
      if (port !== undefined) found.push({ port, pid, name });
    }
  }
  return found;
}

/** `ps` lines of `pid ppid command`. */
function parsePs(text: string): ProcessEntry[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), name: (m[3] ?? '').trim() }] : [];
  });
}

/** The JSON of `Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId,Name`. */
export function parseProcessList(text: string): ProcessEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.flatMap((item) => {
    const p = item as { ProcessId?: unknown; ParentProcessId?: unknown; Name?: unknown };
    return typeof p.ProcessId === 'number' && typeof p.ParentProcessId === 'number'
      ? [
          {
            pid: p.ProcessId,
            ppid: p.ParentProcessId,
            name: typeof p.Name === 'string' ? p.Name : '',
          },
        ]
      : [];
  });
}

/** A process and everything it started, at any depth. */
export function descendants(processes: readonly ProcessEntry[], root: number): Set<number> {
  const tree = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of processes) {
      if (tree.has(p.ppid) && !tree.has(p.pid)) {
        tree.add(p.pid);
        grew = true;
      }
    }
  }
  return tree;
}

/** The ports a process and what it started listen on, each once, in order. */
export function portsOf(
  listening: readonly { port: number; pid: number }[],
  processes: readonly ProcessEntry[],
  root: number,
): number[] {
  const tree = descendants(processes, root);
  return [...new Set(listening.filter((l) => tree.has(l.pid)).map((l) => l.port))].sort(
    (a, b) => a - b,
  );
}

const PROCESS_LIST =
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress';

/** What one side shows of its processes and listening ports. */
export interface SideTable {
  readonly listening: readonly { port: number; pid: number; name?: string }[];
  readonly processes: readonly ProcessEntry[];
}

/** This machine's listening ports and processes: netstat on Windows, lsof on macOS, ss on Linux. */
export async function hostTable(
  run: Runner = execRunner,
  platform: NodeJS.Platform = process.platform,
): Promise<SideTable> {
  if (platform !== 'win32') {
    const listening =
      platform === 'darwin'
        ? parseLsof(
            (await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], {
              // lsof exits with 1 when nothing listens.
              acceptFailure: true,
              timeoutMs: 10_000,
            })) ?? '',
          )
        : parseSs((await run('ss', ['-ltnpH'], { timeoutMs: 10_000 })) ?? '');
    const ps = await run('ps', ['-A', '-o', 'pid=,ppid=,comm='], { timeoutMs: 10_000 });
    return { listening, processes: parsePs(ps ?? '') };
  }
  const [netstat, list] = await Promise.all([
    run('netstat', ['-ano', '-p', 'tcp'], { timeoutMs: 10_000 }),
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PROCESS_LIST], {
      timeoutMs: 20_000,
    }),
  ]);
  const v6 = await run('netstat', ['-ano', '-p', 'tcpv6'], { timeoutMs: 10_000 });
  return {
    listening: [...parseNetstat(netstat ?? ''), ...parseNetstat(v6 ?? '')],
    processes: parseProcessList(list ?? ''),
  };
}

/** A running distribution's listening ports and processes; asking never starts it. */
export async function distroTable(distro: string, run: Runner = execRunner): Promise<SideTable> {
  const out = await run(
    'wsl.exe',
    ['-d', distro, '--exec', 'sh', '-c', 'ss -ltnpH; echo ---; ps -eo pid=,ppid=,comm='],
    { timeoutMs: 10_000 },
  );
  const [ss = '', ps = ''] = (out ?? '').split(/^---$/m);
  return { listening: parseSs(ss), processes: parsePs(ps) };
}

/** Every process listening on a port on one side, named. */
export function listenersOf(side: string, table: SideTable): Listener[] {
  const names = new Map(table.processes.map((p) => [p.pid, p.name]));
  return table.listening.map((l) => ({
    port: l.port,
    side,
    pid: l.pid,
    name: names.get(l.pid) ?? l.name ?? '',
  }));
}
