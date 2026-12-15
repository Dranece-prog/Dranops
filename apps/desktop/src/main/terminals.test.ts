import { describe, expect, it, vi } from 'vitest';

import type { HostEvent } from './pty-host.js';

// Every way to start a process fails the test if used.
const spawned = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('node:child_process', () => {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      spawned.calls.push(`${name} ${JSON.stringify(args)}`);
      throw new Error('the demo must not start a process');
    };
  return {
    spawn: record('spawn'),
    exec: record('exec'),
    execFile: record('execFile'),
    fork: record('fork'),
    spawnSync: record('spawnSync'),
    execSync: record('execSync'),
    execFileSync: record('execFileSync'),
  };
});

const { demoTerminals } = await import('./terminals.js');

const spec = { file: 'agent', args: [], cwd: '/work', cols: 80, rows: 24 };

describe('demo terminals', () => {
  it('print their script, echo what is typed and answer a line, starting nothing', async () => {
    const events: HostEvent[] = [];
    const terminals = demoTerminals((event) => events.push(event));
    terminals.script('t1', 'Welcome\r\n> ');
    await terminals.open('t0', spec);
    expect((await terminals.replay('t0'))?.text).toBe('> ');
    expect(await terminals.open('t1', spec)).toEqual({ ok: true });
    terminals.write('t1', 'lsx\x7f\r');
    expect((await terminals.replay('t1'))?.text).toBe(
      'Welcome\r\n> lsx\b \b\r\nDemo mode: nothing runs here.\r\n> ',
    );
    expect(events.at(-1)).toMatchObject({ type: 'data', id: 't1', seq: 6 });
    expect(spawned.calls).toEqual([]);
  });

  it('answer a line with what the demo gives for it', async () => {
    const terminals = demoTerminals(
      () => undefined,
      (line) => (line === 'ls' ? 'a.txt\r\n' : undefined),
    );
    await terminals.open('t1', spec);
    terminals.write('t1', 'ls\r');
    expect((await terminals.replay('t1'))?.text).toBe('> ls\r\na.txt\r\n> ');
  });

  it('forget a closed terminal', async () => {
    const terminals = demoTerminals(() => undefined);
    await terminals.open('t1', spec);
    terminals.close('t1');
    expect(terminals.isOpen('t1')).toBe(false);
    expect(await terminals.replay('t1')).toBeUndefined();
  });
});
