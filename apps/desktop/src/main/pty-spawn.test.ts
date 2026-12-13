import { describe, expect, it } from 'vitest';

import { ptyHost, type HostEvent } from './pty-host.js';
import { spawnPty } from './pty-spawn.js';

// The real pseudo-terminal of this machine, through the same host as the app.
describe('spawnPty', () => {
  it('runs a program in a real pseudo-terminal, both ways, with accents', async () => {
    const events: HostEvent[] = [];
    let ended: (code: number) => void = () => undefined;
    const exit = new Promise<number>((resolve) => {
      ended = resolve;
    });
    const host = ptyHost({
      spawn: spawnPty,
      emit: (event) => {
        events.push(event);
        if (event.type === 'exit') ended(event.code);
      },
      timers: {
        set: (run, ms) => setTimeout(run, ms),
        clear: (handle) => {
          clearTimeout(handle as ReturnType<typeof setTimeout> | undefined);
        },
      },
    });
    const script = [
      "process.stdout.write('ready ' + process.stdout.columns + '\\n');",
      "process.stdin.on('data', (d) => { process.stdout.write('got ' + d.toString().trim() + '\\n'); process.exit(7); });",
    ].join(' ');
    expect(
      host.open('t1', {
        file: process.execPath,
        args: ['-e', script],
        cwd: process.cwd(),
        cols: 91,
        rows: 20,
      }),
    ).toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    host.write('t1', 'héllo\r');
    expect(await exit).toBe(7);
    const output = events
      .filter((e) => e.type === 'data')
      .map((e) => e.data)
      .join('');
    expect(output).toContain('ready 91');
    expect(output).toContain('got héllo');
    host.closeAll();
  }, 20_000);
});
