import { captureLine, type Card } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { CommandRuns, type CommandRunsDeps } from './command-runs.js';

const card = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  kind: 'command',
  state: 'waiting',
  createdAt: '2026-01-01T10:00:00.000Z',
  instanceId: 'inst-1',
  reason: 'Read the worker log.',
  proposal: { server: 'app-1', command: 'tail -n 2 worker.log', class: 'read' },
  ...over,
});

function setup(options: { opened?: boolean } = {}) {
  const typed: [string, string][] = [];
  const screens = new Map<string, string[]>();
  let ids = 0;
  const deps: CommandRunsDeps = {
    sshTerminal: (key, server) =>
      Promise.resolve(
        server === 'app-1'
          ? { terminalId: `${key}-ssh`, opened: options.opened === true }
          : undefined,
      ),
    write: (terminalId, data) => {
      typed.push([terminalId, data]);
    },
    screen: (terminalId) => Promise.resolve(screens.get(terminalId)),
    newCaptureId: () => `c${String(++ids)}`,
    newSentId: () => `sent-${String(++ids)}`,
  };
  return { runs: new CommandRuns(deps), typed, screens };
}

describe('CommandRuns', () => {
  it('types the command between its marks in the SSH terminal of its server', async () => {
    const { runs, typed } = setup();
    expect(await runs.run(card(), 'session-1')).toEqual({ ok: true });
    expect(typed).toEqual([['session-1-ssh', `${captureLine('tail -n 2 worker.log', 'c1')}\r`]]);
    expect(runs.views('inst-1')).toEqual([
      {
        card: 'card-1',
        server: 'app-1',
        command: 'tail -n 2 worker.log',
        writes: false,
      },
    ]);
  });

  it('types nothing in a terminal it had to open: the user logs in first', async () => {
    const { runs, typed } = setup({ opened: true });
    expect(await runs.run(card(), 'session-1')).toEqual({
      ok: false,
      error: { key: 'support.terminal-opened', params: { server: 'app-1' } },
    });
    expect(typed).toEqual([]);
  });

  it('refuses what is no waiting command for a server it has', async () => {
    const { runs } = setup();
    expect(await runs.run(card({ kind: 'service' }), 'k')).toMatchObject({ ok: false });
    expect(await runs.run(card({ state: 'approved' }), 'k')).toMatchObject({ ok: false });
    expect(
      await runs.run(card({ proposal: { server: 'db-9', command: 'ls' } }), 'k'),
    ).toMatchObject({ ok: false, error: { key: 'support.no-terminal' } });
    expect(await runs.run(card({ proposal: { command: 'ls' } }), 'k')).toMatchObject({
      ok: false,
      error: { key: 'support.local-later' },
    });
  });

  it('sends the output and exit code, filtered, and says what it masked', async () => {
    const { runs, screens } = setup();
    await runs.run(card(), 'session-1');
    screens.set('session-1-ssh', [
      `user@app-1:~$ ${captureLine('tail -n 2 worker.log', 'c1')}`,
      '=DRANOPS-BEGIN=c1=',
      'job 7 failed',
      'DB_PASSWORD=hunter2hunter2',
      '',
      '=DRANOPS-END=c1=1=',
      'user@app-1:~$',
    ]);
    const sent = await runs.send('card-1', true);
    expect(sent).toEqual({
      ok: true,
      masked: [{ kind: 'password', line: 2 }],
      filtered: true,
    });
    expect(runs.read('card-1', 'inst-1')).toBe(
      'On app-1, exit code 1:\n$ tail -n 2 worker.log\njob 7 failed\nDB_PASSWORD=[masked:password]',
    );
    expect(runs.views('inst-1')[0]).toMatchObject({
      sent: { exitCode: 1, masked: [{ kind: 'password', line: 2 }], filtered: true },
    });
  });

  it('sends the text as it is when the user turned the filter off', async () => {
    const { runs, screens } = setup();
    await runs.run(card(), 'k');
    screens.set('k-ssh', [
      '=DRANOPS-BEGIN=c1=',
      'DB_PASSWORD=hunter2hunter2',
      '=DRANOPS-END=c1=0=',
    ]);
    expect(await runs.send('card-1', false)).toEqual({ ok: true, masked: [], filtered: false });
    expect(runs.read('card-1', 'inst-1')).toContain('DB_PASSWORD=hunter2hunter2');
  });

  it('says when the command still runs, or its start was lost, and sends nothing', async () => {
    const { runs, screens } = setup();
    await runs.run(card(), 'k');
    screens.set('k-ssh', ['=DRANOPS-BEGIN=c1=', 'still going']);
    expect(await runs.send('card-1', true)).toEqual({
      ok: false,
      error: { key: 'support.still-running' },
    });
    screens.set('k-ssh', ['line 9999', '=DRANOPS-END=c1=0=']);
    expect(await runs.send('card-1', true)).toEqual({
      ok: false,
      error: { key: 'support.capture-lost' },
    });
    expect(await runs.send('card-9', true)).toMatchObject({ ok: false });
    expect(runs.read('card-1', 'inst-1')).toBeUndefined();
    expect(runs.due(() => true)).toEqual([]);
  });

  it('sends text the user selected, through the filter as well', () => {
    const { runs } = setup();
    const token = ['ghp', '_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
    expect(runs.sendText('inst-1', 'app-1', `export TOKEN=${token}`, true)).toEqual({
      ok: true,
      id: 'sent-1',
      masked: [{ kind: 'token', line: 1 }],
      filtered: true,
    });
    expect(runs.read('sent-1', 'inst-1')).toBe(
      'Selected in the terminal of app-1:\nexport TOKEN=[masked:token]',
    );
    expect(runs.sendText('inst-1', 'app-1', '   ', true)).toEqual({
      ok: false,
      error: { key: 'support.nothing-selected' },
    });
  });

  it('gives a result to the session it was sent to only', () => {
    const { runs } = setup();
    runs.sendText('inst-1', 'app-1', 'abc', true);
    expect(runs.read('sent-1', 'inst-2')).toBeUndefined();
  });

  it('announces each result once, when its session can take a line', () => {
    const { runs } = setup();
    runs.sendText('inst-1', 'app-1', 'abc', true);
    runs.sendText('inst-2', 'db-1', 'def', true);
    expect(runs.due((instanceId) => instanceId === 'inst-1')).toEqual([
      { instanceId: 'inst-1', sent: { id: 'sent-1', server: 'app-1' } },
    ]);
    runs.delivered('sent-1');
    expect(runs.due(() => true)).toEqual([
      { instanceId: 'inst-2', sent: { id: 'sent-2', server: 'db-1' } },
    ]);
  });
});
