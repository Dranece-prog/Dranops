import { describe, expect, it } from 'vitest';

import { ptyClient, type HostPort } from './pty-client.js';
import type { HostEvent, TerminalSpec } from './pty-host.js';
import type { HostReply, HostRequest } from './pty-protocol.js';

/** A utility process the test answers for. */
class FakeHost implements HostPort {
  readonly requests: HostRequest[] = [];
  killed = false;
  private listener: ((message: HostReply | HostEvent) => void) | undefined;
  private exitListener: (() => void) | undefined;
  post(request: HostRequest): void {
    this.requests.push(request);
  }
  onMessage(listener: (message: HostReply | HostEvent) => void): void {
    this.listener = listener;
  }
  onExit(listener: () => void): void {
    this.exitListener = listener;
  }
  kill(): void {
    this.killed = true;
  }
  answer(n: number, result: unknown): void {
    this.listener?.({ type: 'reply', n, result });
  }
  send(event: HostEvent): void {
    this.listener?.(event);
  }
  die(): void {
    this.exitListener?.();
  }
}

const spec: TerminalSpec = { file: 'shell', args: [], cwd: '/work', cols: 80, rows: 24 };

function setup() {
  const hosts: FakeHost[] = [];
  const events: HostEvent[] = [];
  const client = ptyClient(
    () => {
      const host = new FakeHost();
      hosts.push(host);
      return host;
    },
    (event) => events.push(event),
  );
  return { client, hosts, events };
}

describe('ptyClient', () => {
  it('starts the utility process on first use, and matches each answer to its request', async () => {
    const { client, hosts } = setup();
    expect(hosts).toHaveLength(0);
    const opened = client.open('t1', spec);
    const replay = client.replay('t1');
    const [host] = hosts;
    expect(host?.requests).toEqual([
      { n: 1, op: 'open', id: 't1', spec },
      { n: 2, op: 'replay', id: 't1' },
    ]);
    host?.answer(2, { text: 'x', seq: 1 });
    host?.answer(1, { ok: true });
    expect(await opened).toEqual({ ok: true });
    expect(await replay).toEqual({ text: 'x', seq: 1 });
  });

  it('passes the output and the end of each terminal on', () => {
    const { client, hosts, events } = setup();
    void client.open('t1', spec);
    hosts[0]?.send({ type: 'data', id: 't1', data: 'hi', seq: 1 });
    hosts[0]?.send({ type: 'exit', id: 't1', code: 0 });
    expect(events).toEqual([
      { type: 'data', id: 't1', data: 'hi', seq: 1 },
      { type: 'exit', id: 't1', code: 0 },
    ]);
  });

  it('when the utility process dies: ends its terminals, fails what was asked, starts again', async () => {
    const { client, hosts, events } = setup();
    const opened = client.open('t1', spec);
    hosts[0]?.answer(1, { ok: true });
    await opened;
    const replay = client.replay('t1');
    hosts[0]?.die();
    expect(await replay).toBeUndefined();
    expect(events).toEqual([{ type: 'exit', id: 't1', code: -1 }]);
    void client.open('t2', spec);
    expect(hosts).toHaveLength(2);
    expect(hosts[1]?.requests).toEqual([{ n: 3, op: 'open', id: 't2', spec }]);
  });

  it('writes and resizes without waiting for an answer, and stops the process when shut down', () => {
    const { client, hosts } = setup();
    void client.open('t1', spec);
    client.write('t1', 'ls\r');
    client.resize('t1', 100, 30);
    expect(hosts[0]?.requests.slice(1)).toEqual([
      { n: 0, op: 'write', id: 't1', data: 'ls\r' },
      { n: 0, op: 'resize', id: 't1', cols: 100, rows: 30 },
    ]);
    client.shutdown();
    expect(hosts[0]?.killed).toBe(true);
  });

  it('starts no process just to write to or close a terminal it never opened', () => {
    const { client, hosts } = setup();
    client.write('t1', 'x');
    client.close('t1');
    expect(hosts).toHaveLength(0);
  });
});
