import type { LaunchTerminal } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { Message } from '../shared/contract.js';
import { startLaunchTerminals } from './launch-terminals.js';

const START = Date.parse('2026-01-01T10:00:00.000Z');

function setup(options: { ports?: Record<number, ('open' | 'closed')[]>; refuse?: string } = {}) {
  let clock = START;
  const pending: { run: () => void; at: number }[] = [];
  const opened: string[] = [];
  const typed: [string, string][] = [];
  const output = new Map<string, string>();
  const notices: Message[] = [];
  const ports = new Map(Object.entries(options.ports ?? {}).map(([p, l]) => [Number(p), [...l]]));
  const deps = {
    open: (name: string) => {
      if (name === options.refuse) {
        return Promise.resolve({ ok: false as const, error: { key: 'error.terminal' as const } });
      }
      opened.push(name);
      return Promise.resolve({ ok: true as const, terminalId: `shell-${name}` });
    },
    write: (terminalId: string, data: string) => {
      typed.push([terminalId, data]);
    },
    output: (terminalId: string) => Promise.resolve(output.get(terminalId) ?? ''),
    probe: (port: number) => {
      const list = ports.get(port);
      return Promise.resolve(
        list && list.length > 1 ? (list.shift() ?? 'closed') : (list?.[0] ?? 'closed'),
      );
    },
    timers: {
      set: (run: () => void, ms: number) => {
        const entry = { run, at: clock + ms };
        pending.push(entry);
        return entry;
      },
      clear: (handle: unknown) => {
        const i = pending.indexOf(handle as (typeof pending)[number]);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    now: () => new Date(clock).toISOString(),
    notice: (message: Message) => {
      notices.push(message);
    },
  };
  const later = async (seconds: number) => {
    const until = clock + seconds * 1000;
    for (;;) {
      pending.sort((a, b) => a.at - b.at);
      const next = pending[0];
      if (next === undefined || next.at > until) break;
      pending.shift();
      clock = next.at;
      next.run();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    }
    clock = until;
  };
  return { deps, opened, typed, output, notices, later };
}

const DB: LaunchTerminal = { name: 'database', command: 'docker compose up db' };
const API: LaunchTerminal = {
  name: 'backend',
  command: 'npm run api',
  waitFor: { kind: 'port', port: 5432 },
};
const WEB: LaunchTerminal = {
  name: 'frontend',
  command: 'npm run dev',
  waitFor: { kind: 'output', service: 'backend', pattern: 'listening on \\d+' },
};

describe('startLaunchTerminals', () => {
  it('opens every terminal at once, and types each command when what it waits for is there', async () => {
    const t = setup({ ports: { 5432: ['closed', 'open'] } });
    expect(await startLaunchTerminals([DB, API, WEB], t.deps)).toEqual({ ok: true });
    expect(t.opened).toEqual(['database', 'backend', 'frontend']);
    expect(t.typed).toEqual([['shell-database', 'docker compose up db\r']]);
    await t.later(2);
    expect(t.typed).toHaveLength(1);
    await t.later(2);
    expect(t.typed.at(-1)).toEqual(['shell-backend', 'npm run api\r']);
    t.output.set('shell-backend', '\x1b[32mlistening on 3000\x1b[0m');
    await t.later(2);
    expect(t.typed.at(-1)).toEqual(['shell-frontend', 'npm run dev\r']);
    expect(t.notices).toEqual([]);
  });

  it('types a command anyway after a minute, and says what it waited for', async () => {
    const t = setup();
    await startLaunchTerminals([API], t.deps);
    await t.later(58);
    expect(t.typed).toEqual([]);
    await t.later(2);
    expect(t.typed).toEqual([['shell-backend', 'npm run api\r']]);
    expect(t.notices).toEqual([
      { key: 'launch-set.waited-port-closed', params: { name: 'backend', port: '5432' } },
    ]);
  });

  it('says which terminal could not open, and opens the others', async () => {
    const t = setup({ refuse: 'backend' });
    expect(await startLaunchTerminals([DB, API], t.deps)).toEqual({
      ok: false,
      error: { key: 'error.terminal' },
    });
    expect(t.opened).toEqual(['database']);
    expect(t.typed).toEqual([['shell-database', 'docker compose up db\r']]);
  });
});
