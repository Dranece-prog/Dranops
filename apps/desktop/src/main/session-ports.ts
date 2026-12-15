// The ports a session serves: those its process, and what it started for its
// background tasks, listen on, on its side, and that answer where the user's
// browser is. Each side is read once per pass, and only when a session runs a
// background task.

import { formatEnvironment, type Environment } from '@dranops/core';
import { portsOf, type SideTable } from '@dranops/node';

export interface ServingSession {
  readonly sessionId: string;
  readonly environment: Environment;
  readonly pids: readonly number[];
}

export interface PortReaders {
  /** One side's listening ports and processes: `host` or `wsl:<distro>`. */
  readonly table: (side: string) => Promise<SideTable>;
  readonly probe: (port: number) => Promise<'open' | 'closed'>;
}

export async function servedPorts(
  sessions: readonly ServingSession[],
  readers: PortReaders,
): Promise<Map<string, number[]>> {
  const served = new Map<string, number[]>();
  if (sessions.length === 0) return served;
  const sides = [...new Set(sessions.map((s) => formatEnvironment(s.environment)))];
  const tables = new Map<string, SideTable>();
  await Promise.all(
    sides.map(async (side) => {
      // A side that cannot be read, such as a stopped distribution, serves nothing.
      const table = await readers.table(side).catch(() => undefined);
      if (table !== undefined) tables.set(side, table);
    }),
  );
  const answers = new Map<number, Promise<'open' | 'closed'>>();
  const answer = (port: number) => {
    let found = answers.get(port);
    if (found === undefined) {
      found = readers.probe(port);
      answers.set(port, found);
    }
    return found;
  };
  for (const session of sessions) {
    const table = tables.get(formatEnvironment(session.environment));
    if (table === undefined) continue;
    const ports = [
      ...new Set(session.pids.flatMap((pid) => portsOf(table.listening, table.processes, pid))),
    ].sort((a, b) => a - b);
    const open: number[] = [];
    for (const port of ports) if ((await answer(port)) === 'open') open.push(port);
    if (open.length > 0) served.set(session.sessionId, open);
  }
  return served;
}
