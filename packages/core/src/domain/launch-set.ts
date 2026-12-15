// A project's launch terminals: commands started together for an instance,
// such as a database, a backend and a frontend, each in a shell of its own.
// One may wait for a port, or for a text in the output of another of the set.

import { validPattern, validPort, type WaitCondition } from './service.js';

export interface LaunchTerminal {
  /** Its tab's name, unique in the set. */
  readonly name: string;
  /** Typed into its shell once what it waits for is there. */
  readonly command: string;
  /** An output wait names another terminal of the set in `service`. */
  readonly waitFor?: WaitCondition;
}

export interface LaunchSet {
  readonly projectId: string;
  readonly terminals: readonly LaunchTerminal[];
  readonly updatedAt: string;
}

export type LaunchProblemCode =
  | 'name-missing'
  | 'name-repeated'
  | 'command-missing'
  | 'wait-port-invalid'
  | 'wait-terminal-unknown'
  | 'wait-pattern-invalid'
  | 'wait-cycle';

/** What is wrong with one terminal of the set, by its place in the list. */
export interface LaunchProblem {
  readonly index: number;
  readonly code: LaunchProblemCode;
  readonly params?: Readonly<Record<string, string>>;
}

/** Every problem of a set, terminal by terminal; none when it can start. */
export function checkLaunchSet(terminals: readonly LaunchTerminal[]): LaunchProblem[] {
  const problems: LaunchProblem[] = [];
  const names = terminals.map((t) => t.name.trim());
  const byName = new Map(terminals.map((t, i) => [names[i] ?? '', t]));
  terminals.forEach((terminal, index) => {
    const problem = (code: LaunchProblemCode, params?: Record<string, string>) => {
      problems.push({ index, code, ...(params !== undefined ? { params } : {}) });
    };
    const name = names[index] ?? '';
    if (name === '') problem('name-missing');
    else if (names.indexOf(name) !== index) problem('name-repeated', { name });
    if (terminal.command.trim() === '') problem('command-missing');
    const wait = terminal.waitFor;
    if (wait?.kind === 'port' && !validPort(wait.port)) problem('wait-port-invalid');
    if (wait?.kind === 'output') {
      if (!byName.has(wait.service.trim())) {
        problem('wait-terminal-unknown', { name: wait.service });
      } else if (wait.pattern.trim() === '' || !validPattern(wait.pattern)) {
        problem('wait-pattern-invalid', { pattern: wait.pattern });
      } else if (waitsForItself(name, byName)) {
        problem('wait-cycle', { name });
      }
    }
  });
  return problems;
}

/** Whether following what a terminal waits for comes back to it. */
function waitsForItself(name: string, byName: ReadonlyMap<string, LaunchTerminal>): boolean {
  const seen = new Set<string>();
  let current = byName.get(name);
  while (current?.waitFor?.kind === 'output') {
    const next = current.waitFor.service.trim();
    if (next === name) return true;
    if (seen.has(next)) return false;
    seen.add(next);
    current = byName.get(next);
  }
  return false;
}
