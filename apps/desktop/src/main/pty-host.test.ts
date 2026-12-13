import { describe, expect, it } from 'vitest';

import { ptyHost, type HostEvent, type PtyProcess, type TerminalSpec } from './pty-host.js';

/** A pseudo-terminal that records what it is asked and lets the test speak for it. */
class FakePty implements PtyProcess {
  readonly pid = 4242;
  readonly written: string[] = [];
  readonly sizes: [number, number][] = [];
  killed = false;
  private data: ((d: string) => void) | undefined;
  private exit: ((e: { exitCode: number }) => void) | undefined;
  onData(listener: (d: string) => void): void {
    this.data = listener;
  }
  onExit(listener: (e: { exitCode: number }) => void): void {
    this.exit = listener;
  }
  write(d: string): void {
    this.written.push(d);
  }
  resize(cols: number, rows: number): void {
    this.sizes.push([cols, rows]);
  }
  kill(): void {
    this.killed = true;
  }
  say(d: string): void {
    this.data?.(d);
  }
  end(exitCode: number): void {
    this.exit?.({ exitCode });
  }
}

const spec: TerminalSpec = { file: 'shell', args: [], cwd: '/work', cols: 80, rows: 24 };

function setup() {
  const ptys: FakePty[] = [];
  const specs: TerminalSpec[] = [];
  const events: HostEvent[] = [];
  const pending: (() => void)[] = [];
  const host = ptyHost({
    spawn: (s) => {
      if (s.file === 'missing') throw new Error('File not found: missing');
      specs.push(s);
      const pty = new FakePty();
      ptys.push(pty);
      return pty;
    },
    emit: (event) => events.push(event),
    timers: {
      set: (run) => {
        pending.push(run);
        return run;
      },
      clear: (handle) => {
        const at = pending.indexOf(handle as () => void);
        if (at >= 0) pending.splice(at, 1);
      },
    },
    bufferChars: 1000,
  });
  const flush = () => {
    for (const run of pending.splice(0)) run();
  };
  return { host, ptys, specs, events, flush };
}

describe('ptyHost', () => {
  it('starts the program asked for, at the size asked for', () => {
    const { host, specs } = setup();
    expect(host.open('t1', spec)).toEqual({ ok: true });
    expect(specs).toEqual([spec]);
  });

  it('says why a program could not start, and keeps nothing of it', () => {
    const { host } = setup();
    expect(host.open('t1', { ...spec, file: 'missing' })).toEqual({
      ok: false,
      error: 'File not found: missing',
    });
    expect(host.replay('t1')).toBeUndefined();
  });

  it('shows the intro first, then what the program prints', () => {
    const { host, ptys, events, flush } = setup();
    host.open('t1', { ...spec, intro: 'before\r\n' });
    ptys[0]?.say('after');
    flush();
    expect(events).toEqual([{ type: 'data', id: 't1', data: 'before\r\nafter', seq: 1 }]);
  });

  it('refuses a second terminal with the same id', () => {
    const { host } = setup();
    host.open('t1', spec);
    expect(host.open('t1', spec)).toEqual({ ok: false, error: 'Terminal t1 is already open.' });
  });

  it('sends output in batches, numbered, and keeps it for a replay', () => {
    const { host, ptys, events, flush } = setup();
    host.open('t1', spec);
    ptys[0]?.say('a');
    ptys[0]?.say('b');
    expect(events).toEqual([]);
    flush();
    ptys[0]?.say('c');
    flush();
    expect(events).toEqual([
      { type: 'data', id: 't1', data: 'ab', seq: 1 },
      { type: 'data', id: 't1', data: 'c', seq: 2 },
    ]);
    expect(host.replay('t1')).toEqual({ text: 'abc', seq: 2 });
  });

  it('replays only what was sent, so a later batch is neither lost nor doubled', () => {
    const { host, ptys, events, flush } = setup();
    host.open('t1', spec);
    ptys[0]?.say('sent');
    flush();
    ptys[0]?.say(' pending');
    expect(host.replay('t1')).toEqual({ text: 'sent', seq: 1 });
    flush();
    expect(events.at(-1)).toEqual({ type: 'data', id: 't1', data: ' pending', seq: 2 });
  });

  it('writes in order, and refuses to write to a terminal that ended', () => {
    const { host, ptys, flush } = setup();
    host.open('t1', spec);
    expect(host.write('t1', 'ls')).toBe(true);
    expect(host.write('t1', '\r')).toBe(true);
    expect(ptys[0]?.written).toEqual(['ls', '\r']);
    ptys[0]?.end(0);
    flush();
    expect(host.write('t1', 'x')).toBe(false);
    expect(host.write('unknown', 'x')).toBe(false);
  });

  it('passes a new size on, as whole numbers of at least one, and only when it changes', () => {
    const { host, ptys } = setup();
    host.open('t1', spec);
    host.resize('t1', 120.6, 30.2);
    host.resize('t1', 120, 30);
    host.resize('t1', 0, -3);
    expect(ptys[0]?.sizes).toEqual([
      [120, 30],
      [1, 1],
    ]);
  });

  it('reports the end once, after the last output, and keeps the output to replay', () => {
    const { host, ptys, events } = setup();
    host.open('t1', spec);
    ptys[0]?.say('bye');
    ptys[0]?.end(3);
    expect(events).toEqual([
      { type: 'data', id: 't1', data: 'bye', seq: 1 },
      { type: 'exit', id: 't1', code: 3 },
    ]);
    expect(host.replay('t1')).toEqual({ text: 'bye', seq: 1, exitCode: 3 });
    host.resize('t1', 100, 40);
    expect(ptys[0]?.sizes).toEqual([]);
  });

  it('stops a running program when closed, and forgets the terminal', () => {
    const { host, ptys } = setup();
    host.open('t1', spec);
    host.close('t1');
    expect(ptys[0]?.killed).toBe(true);
    expect(host.replay('t1')).toBeUndefined();
  });

  it('stops every program it runs when it is shut down', () => {
    const { host, ptys } = setup();
    host.open('t1', spec);
    host.open('t2', spec);
    ptys[1]?.end(0);
    host.closeAll();
    expect(ptys.map((p) => p.killed)).toEqual([true, false]);
  });
});
