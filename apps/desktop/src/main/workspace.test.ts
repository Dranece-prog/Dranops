import {
  addShell,
  AGENT_MARK,
  AGENT_MARK_ENV,
  emptyLayout,
  type ShellTab,
  type TerminalLayout,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { InstanceView, Message, Outcome, WorkspaceView } from '../shared/contract.js';
import type { HostEvent, TerminalSpec } from './pty-host.js';
import type { Terminals } from './terminals.js';
import { AGENT_QUIET_MS, Workspace, type WorkspaceDeps } from './workspace.js';

/** Terminals that record what they are asked; the test speaks for their programs. */
class FakeTerminals implements Terminals {
  readonly opened = new Map<string, TerminalSpec>();
  readonly written: string[] = [];
  readonly closed: string[] = [];
  outputs = new Map<string, string>();
  refuse = false;
  open(id: string, spec: TerminalSpec) {
    if (this.refuse) return Promise.resolve({ ok: false as const, error: 'cannot start' });
    this.opened.set(id, spec);
    return Promise.resolve({ ok: true as const });
  }
  replay(id: string) {
    return Promise.resolve(
      this.opened.has(id)
        ? { text: this.outputs.get(id) ?? '', seq: 1, cols: 100, rows: 30 }
        : undefined,
    );
  }
  write(id: string, data: string) {
    this.written.push(`${id}: ${data}`);
  }
  resize() {
    // Sizes are not this test's subject.
  }
  close(id: string) {
    this.closed.push(id);
    this.opened.delete(id);
  }
  isOpen(id: string) {
    return this.opened.has(id);
  }
  shutdown() {
    this.opened.clear();
  }
}

function shellTab(id: string): ShellTab {
  return { id, cwd: 'C:\\work', environment: { kind: 'host' } };
}

function view(key: string, extra: Partial<InstanceView> = {}): InstanceView {
  return {
    key,
    instanceId: key,
    sessionId: `s-${key}`,
    status: 'idle',
    environment: 'host',
    cwd: 'C:\\work\\api',
    place: { environment: 'host', path: 'C:\\work\\api' },
    ...extra,
  };
}

type Records = Awaited<ReturnType<WorkspaceDeps['instances']>>;

function setup(
  options: {
    stored?: TerminalLayout[];
    cli?: (args: string[]) => Outcome;
    records?: Records;
    failSession?: boolean;
    distros?: string[];
  } = {},
) {
  const terminals = new FakeTerminals();
  let layouts: TerminalLayout[] = options.stored ?? [];
  const views: WorkspaceView[] = [];
  const notices: Message[] = [];
  const cliCalls: string[][] = [];
  const pending: { run: () => void; ms: number }[] = [];
  let ids = 0;
  const deps: WorkspaceDeps = {
    terminals,
    instances: () => Promise.resolve(options.records),
    runningDistros: () => Promise.resolve(options.distros ?? []),
    layouts: {
      load: () => Promise.resolve(layouts),
      save: (items) => {
        layouts = [...items];
        return Promise.resolve();
      },
    },
    programs: {
      session: (launch) =>
        options.failSession === true || (launch.kind === 'start' && launch.prompt === 'no node')
          ? { ok: false, error: { key: 'error.no-node' } }
          : {
              ok: true,
              program: { file: 'node', args: [launch.kind, launch.id], cwd: 'C:\\home' },
            },
      shell: (environment, cwd) => ({ file: 'pwsh', args: [environment], cwd }),
      ssh: (environment, server) => ({ file: 'ssh', args: [environment, server], cwd: 'C:\\home' }),
    },
    runCli: (args) => {
      cliCalls.push(args);
      return Promise.resolve(options.cli?.(args) ?? { ok: true });
    },
    screenText: (output, size) =>
      Promise.resolve(`${String(size.cols)}x${String(size.rows)}: ${output}`),
    newId: () => {
      ids += 1;
      return `id-${String(ids)}`;
    },
    timers: {
      set: (run, ms) => {
        pending.push({ run, ms });
        return run;
      },
      clear: (handle) => {
        const at = pending.findIndex((p) => p.run === handle);
        if (at >= 0) pending.splice(at, 1);
      },
    },
    push: (v) => views.push(v),
    notice: (m) => notices.push(m),
  };
  const workspace = new Workspace(deps);
  const flush = () => {
    for (const { run } of pending.splice(0)) run();
  };
  /** The terminal has been quiet long enough: only those timers run. */
  const quiet = () => {
    const due = pending.filter((p) => p.ms === AGENT_QUIET_MS);
    for (const p of due) pending.splice(pending.indexOf(p), 1);
    for (const { run } of due) run();
  };
  const event = (e: HostEvent) => {
    workspace.terminalEvent(e);
  };
  return {
    workspace,
    terminals,
    notices,
    cliCalls,
    flush,
    quiet,
    event,
    stored: () => layouts,
    last: () => views.at(-1),
  };
}

describe('Workspace', () => {
  it('launches a session in a terminal, then gives it to the instance once listed', async () => {
    const t = setup();
    await t.workspace.init([]);
    expect(await t.workspace.launch({ ticket: 'API-1' })).toEqual({ ok: true, key: 'id-1' });
    expect(t.terminals.opened.get('session-id-1')).toMatchObject({
      file: 'node',
      args: ['start', 'id-1'],
    });
    expect(t.last()?.launches).toEqual([
      {
        instanceId: 'id-1',
        terminalId: 'session-id-1',
        running: true,
        label: 'API-1',
        choice: { ticket: 'API-1' },
      },
    ]);
    t.workspace.overview([view('id-1', { status: 'ended' })]);
    expect(t.last()?.launches).toEqual([]);
    expect(t.last()?.instances['id-1']?.session).toEqual({
      terminalId: 'session-id-1',
      running: true,
      ready: false,
    });
    t.flush();
    expect(t.stored()).toEqual([{ ...emptyLayout('id-1'), sessionOpen: true }]);
  });

  it('says why a launch cannot start, and opens nothing', async () => {
    const t = setup();
    await t.workspace.init([]);
    expect(await t.workspace.launch({ prompt: 'no node' })).toEqual({
      ok: false,
      error: { key: 'error.no-node' },
    });
    t.terminals.refuse = true;
    expect(await t.workspace.launch({})).toEqual({
      ok: false,
      error: { key: 'error.terminal', params: { reason: 'cannot start' } },
    });
    expect(t.last()?.launches ?? []).toEqual([]);
  });

  it('holds what is typed into a session until the agent shows its prompt', async () => {
    const t = setup();
    await t.workspace.init([]);
    await t.workspace.launch({});
    t.workspace.input('session-id-1', 'hello');
    expect(t.terminals.written).toEqual([]);
    t.workspace.overview([view('id-1', { status: 'ended' })]);
    expect(t.terminals.written).toEqual([]);
    t.workspace.overview([view('id-1', { status: 'idle' })]);
    expect(t.terminals.written).toEqual(['session-id-1: hello']);
    expect(t.last()?.instances['id-1']?.session?.ready).toBe(true);
    t.workspace.input('shell-nope', 'x');
    expect(t.terminals.written).toHaveLength(1);
  });

  it('types a line into a session that waits, but not over what the user typed and has not sent', async () => {
    const t = setup();
    await t.workspace.init([]);
    await t.workspace.launch({});
    expect(t.workspace.canType('id-1')).toBe(false);
    t.workspace.overview([view('id-1', { status: 'idle' })]);
    expect(t.workspace.canType('id-1')).toBe(true);
    t.workspace.input('session-id-1', 'fix the');
    expect(t.workspace.canType('id-1')).toBe(false);
    t.workspace.input('session-id-1', ' cart\r');
    expect(t.workspace.canType('id-1')).toBe(true);
    t.workspace.typeLine('id-1', 'A note.');
    t.flush();
    expect(t.terminals.written.slice(-2)).toEqual(['session-id-1: A note.', 'session-id-1: \r']);
  });

  it('lets what is typed through once the agent has drawn something and waits, before its hooks run', async () => {
    // The agent may ask a question (trust this folder?) before any hook runs.
    const t = setup();
    await t.workspace.init([]);
    await t.workspace.launch({});
    const out = (data: string) => {
      t.event({ type: 'data', id: 'session-id-1', data, seq: 1 });
    };
    t.workspace.input('session-id-1', '\x1b[B\r');
    out('Instance id-1 starting\r\n');
    t.quiet();
    expect(t.terminals.written).toEqual([]);
    out(AGENT_MARK);
    t.quiet();
    expect(t.terminals.written).toEqual([]);
    out('Trust this folder?');
    out(' > No  Yes');
    t.quiet();
    expect(t.terminals.written).toEqual(['session-id-1: \x1b[B\r']);
    expect(t.terminals.opened.get('session-id-1')?.env).toMatchObject({ [AGENT_MARK_ENV]: '1' });
  });

  it('tells the user when a session never got ready', async () => {
    const t = setup();
    await t.workspace.init([]);
    await t.workspace.launch({});
    t.workspace.input('session-id-1', 'hello');
    t.flush();
    expect(t.notices).toContainEqual({ key: 'error.not-ready', params: { seconds: 60 } });
  });

  it('marks the session closed when its program ends, and keeps a failed launch to read', async () => {
    const t = setup();
    await t.workspace.init([]);
    await t.workspace.launch({ project: 'API' });
    await t.workspace.launch({});
    t.workspace.overview([view('id-1')]);
    t.event({ type: 'exit', id: 'session-id-1', code: 0 });
    t.event({ type: 'exit', id: 'session-id-2', code: 1 });
    expect(t.last()?.instances['id-1']?.session).toEqual({
      terminalId: 'session-id-1',
      running: false,
      ready: true,
    });
    expect(t.last()?.launches).toEqual([
      { instanceId: 'id-2', terminalId: 'session-id-2', running: false, label: '', choice: {} },
    ]);
    t.flush();
    expect(t.stored()[0]?.sessionOpen).toBe(false);
    t.workspace.dismissLaunch('id-2');
    expect(t.last()?.launches).toEqual([]);
    expect(t.terminals.closed).toContain('session-id-2');
  });

  it('resumes an instance in a terminal, refusing one whose session already runs here', async () => {
    const t = setup();
    await t.workspace.init([view('a', { status: 'ended' })]);
    expect(await t.workspace.resume('a')).toEqual({ ok: true });
    expect(t.terminals.opened.get('session-a')?.args).toEqual(['resume', 'a']);
    expect(await t.workspace.resume('a')).toEqual({
      ok: false,
      error: { key: 'error.session-open' },
    });
  });

  it('opens shells in the instance folder, follows their folder, and closes them', async () => {
    const t = setup();
    await t.workspace.init([view('a')]);
    expect(await t.workspace.openShell('a')).toEqual({ ok: true, terminalId: 'shell-id-1' });
    expect(t.terminals.opened.get('shell-id-1')).toMatchObject({
      file: 'pwsh',
      args: ['host'],
      cwd: 'C:\\work\\api',
    });
    t.event({
      type: 'data',
      id: 'shell-id-1',
      data: '\x1b]9;9;C:\\work\\api\\src\x1b\\> ',
      seq: 1,
    });
    expect(t.last()?.instances.a).toMatchObject({
      active: 'id-1',
      shells: [{ id: 'id-1', terminalId: 'shell-id-1', cwd: 'C:\\work\\api\\src', running: true }],
    });
    t.workspace.place('a', 'id-1', 'tabs', 'right');
    expect(t.last()?.instances.a).toMatchObject({
      active: 'session',
      tree: { kind: 'split', axis: 'row', children: [{ id: 'tabs' }, { id: 'id-1' }] },
    });
    t.workspace.resize('a', [], 0, 0.1);
    expect(t.last()?.instances.a?.tree).toMatchObject({ sizes: [0.6, 0.4] });
    t.workspace.unplace('a', 'id-1');
    expect(t.last()?.instances.a?.tree).toBeUndefined();
    t.workspace.place('a', 'id-1', 'tabs', 'bottom');
    t.workspace.closeShell('a', 'id-1');
    expect(t.terminals.closed).toEqual(['shell-id-1']);
    t.flush();
    expect(t.stored()).toEqual([emptyLayout('a')]);
  });

  it("opens a named shell for a project's launch terminal, and keeps its name", async () => {
    const t = setup();
    await t.workspace.init([view('a')]);
    expect(await t.workspace.openShell('a', 'backend')).toEqual({
      ok: true,
      terminalId: 'shell-id-1',
    });
    expect(t.last()?.instances.a?.shells).toMatchObject([
      { id: 'id-1', name: 'backend', terminalId: 'shell-id-1' },
    ]);
    t.flush();
    expect(t.stored()[0]?.shells).toMatchObject([{ id: 'id-1', name: 'backend' }]);
    t.workspace.input('shell-id-1', 'npm run api\r');
    expect(t.terminals.written).toContain('shell-id-1: npm run api\r');
  });

  it('opens a WSL shell in the project folder inside the distribution', async () => {
    const t = setup();
    await t.workspace.init([
      view('a', { place: { environment: 'wsl:Ubuntu', path: '/home/user/api' } }),
    ]);
    await t.workspace.openShell('a');
    expect(t.terminals.opened.get('shell-id-1')).toMatchObject({
      args: ['wsl:Ubuntu'],
      cwd: '/home/user/api',
    });
  });

  it('puts an instance aside through the command line, stopping its shells first', async () => {
    const t = setup();
    await t.workspace.init([view('a')]);
    await t.workspace.openShell('a');
    expect(await t.workspace.lifecycle('a', 'archive')).toEqual({ ok: true });
    expect(t.terminals.closed).toEqual(['shell-id-1']);
    expect(t.cliCalls).toEqual([['archive', 'a']]);
    // Kept, to come back if the instance is resumed.
    t.flush();
    expect(t.stored()[0]?.shells).toHaveLength(1);
    expect(await t.workspace.lifecycle('a', 'forget')).toEqual({ ok: true });
    t.flush();
    expect(t.stored()).toEqual([]);
  });

  it('asks the command line to force when told to', async () => {
    const t = setup();
    await t.workspace.init([view('a')]);
    await t.workspace.lifecycle('a', 'archive', true);
    expect(t.cliCalls).toEqual([['archive', 'a', '--force']]);
  });

  it('refuses to put aside an instance whose session runs in the app', async () => {
    const t = setup();
    await t.workspace.init([view('a', { status: 'ended' })]);
    await t.workspace.resume('a');
    expect(await t.workspace.lifecycle('a', 'sleep')).toEqual({
      ok: false,
      error: { key: 'error.session-running' },
    });
    expect(t.cliCalls).toEqual([]);
  });

  it('passes on what the command line refused', async () => {
    const t = setup({
      cli: () => ({
        ok: false,
        error: { key: 'error.command', params: { reason: 'It is already archived.' } },
      }),
    });
    await t.workspace.init([view('a')]);
    expect(await t.workspace.lifecycle('a', 'archive')).toEqual({
      ok: false,
      error: { key: 'error.command', params: { reason: 'It is already archived.' } },
    });
  });

  it('stops a session on request, which then counts as closed', async () => {
    const t = setup();
    await t.workspace.init([view('a', { status: 'ended' })]);
    await t.workspace.resume('a');
    t.workspace.stopSession('a');
    expect(t.terminals.closed).toEqual(['session-a']);
    expect(t.last()?.instances.a?.session).toBeUndefined();
    t.flush();
    expect(t.stored()[0]?.sessionOpen).toBe(false);
  });

  it('after a restart: resumes the sessions it held, reopens shells where they were, with their last output', async () => {
    const stored: TerminalLayout[] = [
      {
        instanceId: 'a',
        shells: [
          {
            id: 'sh',
            cwd: 'C:\\work\\api\\src',
            environment: { kind: 'host' },
            tail: 'PS> dir\r\n',
          },
        ],
        active: 'sh',
        sessionOpen: true,
      },
      { ...emptyLayout('b'), sessionOpen: true },
    ];
    const t = setup({ stored });
    await t.workspace.init([view('a', { status: 'ended' }), view('b', { status: 'idle' })]);
    expect([...t.terminals.opened.keys()]).toEqual(['session-a', 'shell-sh']);
    expect(t.terminals.opened.get('shell-sh')).toMatchObject({ cwd: 'C:\\work\\api\\src' });
    // Shown above the shell: a new shell's console starts on a clear screen.
    expect(t.last()?.instances.a?.shells[0]?.previous).toBe('PS> dir\r\n');
    expect(t.last()?.instances.a?.active).toBe('sh');
  });

  it('keeps the arrangement of an archived instance, which the overview does not list', async () => {
    const stored = [{ ...addShell(emptyLayout('old'), shellTab('sh')), sessionOpen: true }];
    const t = setup({
      stored,
      records: [
        { id: 'old', state: 'archived', sessionIds: ['s-old'], environment: { kind: 'host' } },
      ],
    });
    await t.workspace.init([]);
    expect(t.terminals.opened.size).toBe(0);
    await t.workspace.saveTails();
    await t.workspace.flush();
    expect(t.stored()).toEqual(stored);
  });

  it('after a restart: leaves what runs in a stopped WSL distribution closed, until it is resumed', async () => {
    const wsl = { kind: 'wsl' as const, distro: 'Ubuntu' };
    const stored: TerminalLayout[] = [
      {
        ...emptyLayout('w'),
        shells: [{ id: 'sh', cwd: '/home/u/p', environment: wsl, tail: 'u@pc:~/p$ ls' }],
        sessionOpen: true,
      },
    ];
    const records = [{ id: 'w', state: 'active' as const, sessionIds: ['s-w'], environment: wsl }];
    const there = view('w', {
      status: 'ended',
      environment: 'wsl:Ubuntu',
      place: { environment: 'wsl:Ubuntu', path: '/home/u/p' },
    });
    const t = setup({ stored, records, distros: [] });
    await t.workspace.init([there]);
    // Opening a terminal there would start the distribution without being asked.
    expect(t.terminals.opened.size).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.last()?.instances.w?.session).toBeUndefined();
    expect(t.last()?.instances.w?.shells[0]).toMatchObject({
      running: false,
      previous: 'u@pc:~/p$ ls',
    });
    await t.workspace.flush();
    expect(t.stored()).toEqual(stored);

    await t.workspace.resume('w');
    expect(t.notices).toEqual([{ key: 'wsl.starting', params: { distro: 'Ubuntu' } }]);
    expect([...t.terminals.opened.keys()]).toEqual(['session-w', 'shell-sh']);

    const up = setup({ stored, records, distros: ['ubuntu'] });
    await up.workspace.init([there]);
    expect([...up.terminals.opened.keys()]).toEqual(['session-w', 'shell-sh']);
    await up.workspace.resume('w');
    expect(up.notices).toEqual([]);
  });

  it('says so when a session it held cannot be resumed after a restart', async () => {
    const t = setup({
      stored: [{ ...emptyLayout('a'), sessionOpen: true }],
      failSession: true,
    });
    await t.workspace.init([view('a', { status: 'ended' })]);
    expect(t.notices).toEqual([{ key: 'error.no-node' }]);
    expect(t.last()?.instances.a?.session).toBeUndefined();
  });

  it('reopens the shells of an instance it resumes', async () => {
    const t = setup();
    await t.workspace.init([view('a', { status: 'ended' })]);
    await t.workspace.openShell('a');
    await t.workspace.lifecycle('a', 'sleep');
    expect(t.terminals.isOpen('shell-id-1')).toBe(false);
    await t.workspace.resume('a');
    expect(t.terminals.opened.get('shell-id-1')).toMatchObject({ cwd: 'C:\\work\\api' });
    expect(t.last()?.instances.a?.shells[0]?.running).toBe(true);
  });

  it('keeps the output from before a restart in what it saves next', async () => {
    // Quit again before the shell shows anything new: what came before stays.
    const stored: TerminalLayout[] = [
      {
        ...emptyLayout('a'),
        shells: [{ ...shellTab('sh'), tail: 'PS> echo café\ncafé' }],
      },
    ];
    const t = setup({ stored });
    await t.workspace.init([view('a')]);
    t.terminals.outputs.set('shell-sh', 'PS C:\\work>');
    await t.workspace.saveTails();
    await t.workspace.saveTails();
    t.flush();
    expect(t.stored()[0]?.shells[0]?.tail).toBe('PS> echo café\ncafé\n100x30: PS C:\\work>');
  });

  it('keeps the end of each shell output, as plain text', async () => {
    const t = setup();
    await t.workspace.init([view('a')]);
    await t.workspace.openShell('a');
    t.terminals.outputs.set('shell-id-1', 'PS C:\\work> git status');
    await t.workspace.saveTails();
    t.flush();
    expect(t.stored()[0]?.shells[0]?.tail).toBe('100x30: PS C:\\work> git status');
    expect(t.last()?.instances.a?.shells[0]?.previous).toBeUndefined();
  });

  describe('support sessions', () => {
    const support = (extra: Partial<InstanceView> = {}) =>
      view('id-1', {
        role: 'support',
        support: {
          channel: 'email',
          summary: 'Orders pending',
          target: 'production',
          servers: ['app-1', 'deploy@db-1'],
          sshSide: 'wsl:Ubuntu',
        },
        ...extra,
      });

    it('opens an SSH terminal per server once the launch is listed, the first beside the session', async () => {
      const t = setup();
      await t.workspace.init([]);
      await t.workspace.launch({ role: 'support' });
      t.workspace.overview([support()]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(t.terminals.opened.get('shell-id-2')).toMatchObject({
        file: 'ssh',
        args: ['wsl:Ubuntu', 'app-1'],
      });
      expect(t.terminals.opened.get('shell-id-3')).toMatchObject({
        file: 'ssh',
        args: ['wsl:Ubuntu', 'deploy@db-1'],
      });
      const terminals = t.last()?.instances['id-1'];
      expect(terminals?.shells.map((s) => [s.name, s.ssh])).toEqual([
        ['app-1', 'app-1'],
        ['deploy@db-1', 'deploy@db-1'],
      ]);
      expect(terminals?.tree).toMatchObject({ children: [{ id: 'tabs' }, { id: 'id-2' }] });
      t.flush();
      expect(t.stored()[0]?.shells[0]).toMatchObject({
        name: 'app-1',
        ssh: 'app-1',
        environment: { kind: 'wsl', distro: 'Ubuntu' },
      });
    });

    it('opens an SSH terminal again on request, to a server of the request only', async () => {
      const t = setup();
      await t.workspace.init([support()]);
      expect(await t.workspace.openSsh('id-1', 'app-1')).toEqual({
        ok: true,
        terminalId: 'shell-id-1',
      });
      expect(await t.workspace.openSsh('id-1', 'other')).toEqual({
        ok: false,
        error: { key: 'error.gone' },
      });
      expect(await t.workspace.openSsh('id-1', '-oProxyCommand=x')).toEqual({
        ok: false,
        error: { key: 'error.gone' },
      });
      expect([...t.terminals.opened.keys()]).toEqual(['shell-id-1']);
    });

    it('finds the running SSH terminal of a server, or opens one and says so', async () => {
      const t = setup();
      await t.workspace.init([support()]);
      expect(await t.workspace.sshTerminal('id-1', 'app-1')).toEqual({
        terminalId: 'shell-id-1',
        opened: true,
      });
      expect(await t.workspace.sshTerminal('id-1', 'app-1')).toEqual({
        terminalId: 'shell-id-1',
        opened: false,
      });
      // A connection that ended is no terminal to type in.
      t.event({ type: 'exit', id: 'shell-id-1', code: 255 });
      expect(await t.workspace.sshTerminal('id-1', 'app-1')).toEqual({
        terminalId: 'shell-id-2',
        opened: true,
      });
      expect(await t.workspace.sshTerminal('id-1', 'other')).toBeUndefined();
    });

    it('finds a running terminal in the session’s folder for a local command, or opens one', async () => {
      const t = setup();
      await t.workspace.init([
        support({ place: { environment: 'wsl:Ubuntu', path: '/home/u/kb' } }),
      ]);
      // An SSH terminal is no local one.
      await t.workspace.openSsh('id-1', 'app-1');
      expect(await t.workspace.localTerminal('id-1')).toEqual({
        terminalId: 'shell-id-2',
        opened: true,
        environment: 'wsl:Ubuntu',
      });
      expect(t.terminals.opened.get('shell-id-2')).toMatchObject({
        file: 'pwsh',
        args: ['wsl:Ubuntu'],
        cwd: '/home/u/kb',
      });
      expect(await t.workspace.localTerminal('id-1')).toEqual({
        terminalId: 'shell-id-2',
        opened: false,
        environment: 'wsl:Ubuntu',
      });
      expect(await t.workspace.localTerminal('nobody')).toBeUndefined();
    });

    it('does not follow a folder an SSH terminal reports: it is the server’s', async () => {
      const t = setup();
      await t.workspace.init([support()]);
      await t.workspace.openSsh('id-1', 'app-1');
      t.event({ type: 'data', id: 'shell-id-1', data: '\x1b]7;file://app-1/var/log\x07', seq: 1 });
      t.flush();
      expect(t.stored()[0]?.shells[0]?.cwd).toBe('~');
    });

    it('after a restart: connects its SSH terminals again', async () => {
      const stored: TerminalLayout[] = [
        addShell(emptyLayout('id-1'), {
          id: 'sh',
          name: 'app-1',
          ssh: 'app-1',
          cwd: '~',
          environment: { kind: 'host' },
        }),
      ];
      const t = setup({ stored });
      await t.workspace.init([support()]);
      expect(t.terminals.opened.get('shell-sh')).toMatchObject({
        file: 'ssh',
        args: ['host', 'app-1'],
      });
    });
  });
});
