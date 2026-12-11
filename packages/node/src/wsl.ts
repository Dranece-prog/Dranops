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

/** The agent CLI and the Node.js that runs Dranops' hooks, inside a distribution. */
export interface WslAgent {
  readonly agent?: string;
  readonly node?: string;
  readonly nodeMajor?: number;
}

// Run by an interactive bash, so a PATH set in ~/.bashrc (nvm...) counts. The
// agent CLI is also looked for where its installers put it. The Node.js next to
// it is preferred: a distribution's default node can be too old for the hooks.
const WSL_AGENT_PROBE = [
  'a=$(command -v claude)',
  'if [ -z "$a" ]; then',
  '  for f in "$HOME/.local/bin/claude" "$HOME/.claude/local/claude" /usr/local/bin/claude "$HOME"/.nvm/versions/node/*/bin/claude; do',
  '    [ -x "$f" ] && a=$f',
  '  done',
  'fi',
  'n=""',
  '[ -n "$a" ] && [ -x "$(dirname "$a")/node" ] && n="$(dirname "$a")/node"',
  '[ -z "$n" ] && n=$(command -v node)',
  'printf "DRANOPS agent=%s\\n" "$a"',
  'printf "DRANOPS node=%s\\n" "$n"',
  '[ -n "$n" ] && printf "DRANOPS node-version=%s\\n" "$("$n" --version 2>/dev/null)"',
  'true',
].join('\n');

/** Reads the probe's marked lines; anything else an interactive shell prints is ignored. */
export function parseWslAgentProbe(out: string): WslAgent {
  const value = (name: string): string | undefined => {
    const line = out.split(/\r?\n/).find((l) => l.startsWith(`DRANOPS ${name}=`));
    const text = line?.slice(`DRANOPS ${name}=`.length).trim();
    return text !== undefined && text !== '' ? text : undefined;
  };
  const agent = value('agent');
  const node = value('node');
  const major = /^v(\d+)\./.exec(value('node-version') ?? '')?.[1];
  return {
    ...(agent?.startsWith('/') === true ? { agent } : {}),
    ...(node?.startsWith('/') === true ? { node } : {}),
    ...(major !== undefined ? { nodeMajor: Number(major) } : {}),
  };
}

/** Looks for the agent CLI and Node.js in a distribution; undefined when wsl.exe fails. */
export async function findWslAgent(
  distro: string,
  run: Runner = execRunner,
): Promise<WslAgent | undefined> {
  const out = await run('wsl.exe', ['-d', distro, '-e', 'bash', '-ic', WSL_AGENT_PROBE], {
    timeoutMs: 30_000,
  });
  return out === undefined ? undefined : parseWslAgentProbe(out);
}

/**
 * The agent CLI started inside a distribution. `-e` passes the arguments as they
 * are; `-- <command>` would hand them to a shell, which breaks on `Bash(ls)`.
 */
export function wslAgentCommand(where: {
  readonly distro: string;
  readonly cwd: string;
  readonly agent: string;
  readonly args: readonly string[];
}): { program: string; args: string[] } {
  return {
    program: 'wsl.exe',
    args: ['-d', where.distro, '--cd', where.cwd, '-e', where.agent, ...where.args],
  };
}

/** Environment that carries the instance id across to Linux processes. */
export function wslEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  instanceId: string,
): Record<string, string | undefined> {
  const shared = (env.WSLENV ?? '')
    .split(':')
    .filter((v) => v !== '' && !/^DRANOPS_INSTANCE(\/|$)/.test(v));
  return {
    ...env,
    DRANOPS_INSTANCE: instanceId,
    WSLENV: [...shared, 'DRANOPS_INSTANCE/u'].join(':'),
  };
}
