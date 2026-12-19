// The instances' terminals, as the main process runs them: a session terminal
// that runs the command line (`dranops start` / `dranops resume`), shells, the
// arrangement the user chose, and what comes back after a restart. Everything
// it touches is given, so it is tested without processes or files.

import {
  addShell,
  AGENT_MARK,
  AGENT_MARK_ENV,
  closeShell,
  emptyLayout,
  layoutOf,
  isSshDestination,
  parseEnvironment,
  placeTerminal,
  resizeLayout,
  sessionClosed,
  sessionOpened,
  setActive,
  shellMoved,
  shellTail,
  TABS_PANE,
  toRestore,
  unplaceTerminal,
  withLayout,
  type DropEdge,
  type Instance,
  type TerminalLayout,
} from '@dranops/core';

import type {
  InstanceTerminals,
  InstanceView,
  LaunchChoice,
  LaunchView,
  LifecycleAction,
  Message,
  Outcome,
  WorkspaceView,
} from '../shared/contract.js';
import { InputGate, unsentInput } from './input-gate.js';
import type { HostEvent, TerminalSpec } from './pty-host.js';
import type { Timers } from './scheduler.js';
import { cwdFromOutput, type Launch, type Program } from './shells.js';
import type { Terminals } from './terminals.js';

export interface WorkspaceDeps {
  readonly terminals: Terminals;
  /**
   * Every instance of the store, archived ones included (the overview leaves
   * them out); undefined to go by the overview alone, as the demo does.
   */
  readonly instances: () => Promise<
    readonly Pick<Instance, 'id' | 'state' | 'sessionIds' | 'environment'>[] | undefined
  >;
  /**
   * The WSL distributions that run now (asking never starts one); undefined
   * when that is not to be looked at, as in the demo.
   */
  readonly runningDistros: () => Promise<readonly string[] | undefined>;
  readonly layouts: {
    load(): Promise<readonly TerminalLayout[]>;
    save(layouts: readonly TerminalLayout[]): Promise<void>;
  };
  readonly programs: {
    /** The command line for a session terminal; why not when it cannot run. */
    session(
      launch: Launch,
    ):
      | { readonly ok: true; readonly program: Program }
      | { readonly ok: false; readonly error: Message };
    /** A shell in this folder, on this side (`host` or `wsl:<distro>`). */
    shell(environment: string, cwd: string): Program;
    /** An SSH terminal to this server, run on this side. */
    ssh(environment: string, server: string): Program;
  };
  /** Runs `dranops <args>` without a terminal. */
  readonly runCli: (args: string[]) => Promise<Outcome>;
  /** The lines an output shows on a screen this wide. */
  readonly screenText: (
    output: string,
    size: { readonly cols: number; readonly rows?: number },
  ) => Promise<string>;
  readonly newId: () => string;
  readonly timers: Timers;
  readonly push: (view: WorkspaceView) => void;
  readonly notice: (message: Message) => void;
}

/** Statuses an agent shows once it is up, waiting for the user or working. */
const DOWN = new Set(['ended', 'blocked', 'sleeping', 'archived']);

/**
 * The agent has drawn something and stopped writing for this long: it waits for
 * the user, at its prompt or at a question it asks before any hook runs.
 */
export const AGENT_QUIET_MS = 1000;

/** Layouts are written this long after the last change, not on every keystroke. */
const SAVE_DELAY_MS = 500;
/** Between a typed message and the key that sends it. */
const SUBMIT_DELAY_MS = 300;
/** Lines of a shell's output kept for after a restart, as `screenText` keeps them. */
const TAIL_LINES = 300;
const COLS = 120;
const ROWS = 30;

interface Session {
  readonly terminalId: string;
  readonly gate: InputGate;
  running: boolean;
  ready: boolean;
  /** The user typed something at the prompt and has not sent it. */
  unsent: boolean;
  /** The command line has marked where the agent's output starts. */
  agentStarted: boolean;
  quietTimer?: unknown;
  /** Set while it is a launch not yet listed as an instance. */
  launchLabel?: string;
  launchChoice?: LaunchChoice;
}

const sessionTerminal = (key: string) => `session-${key}`;
const shellTerminal = (shellId: string) => `shell-${shellId}`;

export class Workspace {
  private layouts: TerminalLayout[] = [];
  private readonly sessions = new Map<string, Session>();
  /** Shell terminal id → its instance and shell. */
  private readonly shells = new Map<
    string,
    { key: string; shellId: string; running: boolean; ssh?: string }
  >();
  /** What reopened shells showed before the restart, by shell id. */
  private readonly previous = new Map<string, string>();
  private views = new Map<string, InstanceView>();
  private saveTimer: unknown;

  constructor(private readonly deps: WorkspaceDeps) {}

  /** Loads the layouts and brings back what the app held when it stopped. */
  async init(instances: readonly InstanceView[]): Promise<void> {
    this.remember(instances);
    const stored = await this.deps.layouts.load();
    const fromViews = instances.flatMap((i) =>
      i.instanceId === undefined
        ? []
        : [
            {
              id: i.key,
              state: i.status === 'sleeping' ? ('sleeping' as const) : ('active' as const),
              sessionIds: [i.sessionId],
              environment: parseEnvironment(i.environment) ?? { kind: 'host' as const },
            },
          ],
    );
    const records = (await this.deps.instances()) ?? fromViews;
    const running = new Set(instances.filter((i) => !DOWN.has(i.status)).map((i) => i.sessionId));
    const plan = toRestore(records, stored, running);
    this.layouts = [...plan.layouts];
    // A terminal in a stopped distribution would start it: that waits for the user.
    const environments = new Map(records.map((r) => [r.id, r.environment]));
    for (const key of plan.resume) {
      if ((await this.stoppedDistro(environments.get(key))) !== undefined) continue;
      const resumed = await this.openSession(key, { kind: 'resume', id: key });
      if (!resumed.ok) {
        this.change(key, sessionClosed);
        this.deps.notice(resumed.error);
      }
    }
    for (const { instanceId, shell } of plan.shells) {
      const waits = (await this.stoppedDistro(shell.environment)) !== undefined;
      const started = waits
        ? { ok: true }
        : await this.startShell(instanceId, shell.id, shell.environment, shell.cwd, shell.ssh);
      if (started.ok && shell.tail !== undefined && shell.tail !== '') {
        this.previous.set(shell.id, shell.tail);
      }
    }
    if (plan.layouts.length !== stored.length) this.save();
    this.publish();
  }

  /** A new overview: launches become instances, sessions get ready. */
  overview(instances: readonly InstanceView[]): void {
    this.remember(instances);
    let changed = false;
    for (const [key, session] of this.sessions) {
      const view = this.views.get(key);
      if (!view) continue;
      if (session.launchLabel !== undefined) {
        delete session.launchLabel;
        if (session.running) this.change(key, sessionOpened);
        changed = true;
        if (view.support !== undefined) void this.openSshTerminals(key, view.support.servers);
      }
      if (!session.ready && session.running && !DOWN.has(view.status)) {
        this.markReady(session);
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  terminalEvent(event: HostEvent): void {
    const shell = this.shells.get(event.id);
    if (shell) {
      if (event.type === 'exit') {
        shell.running = false;
        this.publish();
        return;
      }
      // An SSH terminal reports the server's folders, not one to reopen in.
      const cwd = shell.ssh === undefined ? cwdFromOutput(event.data) : undefined;
      if (cwd !== undefined) {
        this.change(shell.key, (l) => shellMoved(l, shell.shellId, cwd));
        this.publish();
      }
      return;
    }
    if (event.type !== 'exit') {
      this.agentOutput(event.id, event.data);
      return;
    }
    for (const [key, session] of this.sessions) {
      if (session.terminalId !== event.id) continue;
      session.running = false;
      if (session.launchLabel === undefined) this.change(key, sessionClosed);
      this.publish();
    }
  }

  /** Keys and pasted text from the window. */
  input(terminalId: string, data: string): void {
    for (const session of this.sessions.values()) {
      if (session.terminalId === terminalId) {
        session.unsent = unsentInput(session.unsent, data);
        session.gate.write(data);
        return;
      }
    }
    if (this.shells.has(terminalId)) this.deps.terminals.write(terminalId, data);
  }

  async launch(
    choice: LaunchChoice,
  ): Promise<{ ok: true; key: string } | { ok: false; error: Message }> {
    const key = this.deps.newId();
    const opened = await this.openSession(key, { kind: 'start', id: key, ...choice });
    if (!opened.ok) return opened;
    const session = this.sessions.get(key);
    if (session) {
      session.launchLabel = choice.ticket ?? choice.project ?? choice.feature ?? '';
      session.launchChoice = choice;
    }
    this.publish();
    return { ok: true, key };
  }

  async resume(key: string): Promise<Outcome> {
    await this.announceStart(this.views.get(key)?.environment);
    const outcome = await this.openSession(key, { kind: 'resume', id: key });
    if (outcome.ok) {
      this.change(key, sessionOpened);
      // Its shells come back with it, where they were.
      for (const shell of layoutOf(this.layouts, key).shells) {
        if (this.shells.get(shellTerminal(shell.id))?.running === true) continue;
        // An ended shell keeps its terminal for reading until it starts again.
        this.deps.terminals.close(shellTerminal(shell.id));
        this.shells.delete(shellTerminal(shell.id));
        await this.startShell(key, shell.id, shell.environment, shell.cwd, shell.ssh);
      }
      this.publish();
    }
    return outcome;
  }

  /** Runs an instance's workflow from where it is, in its session terminal. */
  async runStep(key: string): Promise<Outcome> {
    await this.announceStart(this.views.get(key)?.environment);
    const outcome = await this.openSession(key, { kind: 'step', id: key });
    if (outcome.ok) {
      this.change(key, sessionOpened);
      this.publish();
    }
    return outcome;
  }

  stopSession(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    this.deps.terminals.close(session.terminalId);
    this.sessions.delete(key);
    this.change(key, sessionClosed);
    this.publish();
  }

  dismissLaunch(instanceId: string): void {
    const session = this.sessions.get(instanceId);
    if (session?.launchLabel === undefined) return;
    this.deps.terminals.close(session.terminalId);
    this.sessions.delete(instanceId);
    this.publish();
  }

  async lifecycle(key: string, action: LifecycleAction, force = false): Promise<Outcome> {
    if (this.sessions.get(key)?.running === true) {
      return { ok: false, error: { key: 'error.session-running' } };
    }
    // Put aside means its terminals stop; the arrangement stays for a resume.
    for (const [terminalId, shell] of [...this.shells]) {
      if (shell.key !== key) continue;
      this.deps.terminals.close(terminalId);
      this.shells.delete(terminalId);
    }
    const session = this.sessions.get(key);
    if (session) {
      this.deps.terminals.close(session.terminalId);
      this.sessions.delete(key);
    }
    const outcome = await this.deps.runCli([action, key, ...(force ? ['--force'] : [])]);
    if (outcome.ok && action === 'forget') {
      this.layouts = this.layouts.filter((l) => l.instanceId !== key);
      this.save();
    }
    this.publish();
    return outcome;
  }

  /** Opens a shell in the instance's folder; a launch terminal's has its name. */
  async openShell(
    key: string,
    name?: string,
  ): Promise<{ ok: true; terminalId: string } | { ok: false; error: Message }> {
    const place = this.views.get(key)?.place;
    const environment = place ? parseEnvironment(place.environment) : undefined;
    if (!place || !environment) return { ok: false, error: { key: 'error.gone' } };
    await this.announceStart(place.environment);
    const shellId = this.deps.newId();
    const outcome = await this.startShell(key, shellId, environment, place.path);
    if (!outcome.ok) return outcome;
    this.change(key, (l) =>
      addShell(l, {
        id: shellId,
        ...(name !== undefined ? { name } : {}),
        cwd: place.path,
        environment,
      }),
    );
    this.publish();
    return { ok: true, terminalId: shellTerminal(shellId) };
  }

  /** Opens an SSH terminal to one of a support request's servers, on the request's side. */
  async openSsh(
    key: string,
    server: string,
  ): Promise<{ ok: true; terminalId: string } | { ok: false; error: Message }> {
    const support = this.views.get(key)?.support;
    const environment = support ? parseEnvironment(support.sshSide) : undefined;
    if (
      !support ||
      !environment ||
      !support.servers.includes(server) ||
      !isSshDestination(server)
    ) {
      return { ok: false, error: { key: 'error.gone' } };
    }
    await this.announceStart(support.sshSide);
    const shellId = this.deps.newId();
    const cwd = '~';
    const outcome = await this.startShell(key, shellId, environment, cwd, server);
    if (!outcome.ok) return outcome;
    this.change(key, (l) =>
      addShell(l, { id: shellId, name: server, ssh: server, cwd, environment }),
    );
    this.publish();
    return { ok: true, terminalId: shellTerminal(shellId) };
  }

  /** The running SSH terminal of a session's server; one is opened when there is none. */
  async sshTerminal(
    key: string,
    server: string,
  ): Promise<{ terminalId: string; opened: boolean } | undefined> {
    for (const [terminalId, shell] of this.shells) {
      if (shell.key === key && shell.ssh === server && shell.running) {
        return { terminalId, opened: false };
      }
    }
    const opened = await this.openSsh(key, server);
    return opened.ok ? { terminalId: opened.terminalId, opened: true } : undefined;
  }

  /**
   * A running terminal in a session's own folder, for a local command; one is
   * opened when there is none. Its side says which shell it runs.
   */
  async localTerminal(
    key: string,
  ): Promise<{ terminalId: string; opened: boolean; environment: string } | undefined> {
    const environment = this.views.get(key)?.place?.environment;
    if (environment === undefined) return undefined;
    for (const [terminalId, shell] of this.shells) {
      if (shell.key === key && shell.ssh === undefined && shell.running) {
        return { terminalId, opened: false, environment };
      }
    }
    const opened = await this.openShell(key);
    return opened.ok ? { terminalId: opened.terminalId, opened: true, environment } : undefined;
  }

  /** A new support session's SSH terminals, the first shown beside it. */
  private async openSshTerminals(key: string, servers: readonly string[]): Promise<void> {
    let first: string | undefined;
    for (const server of servers) {
      const opened = await this.openSsh(key, server);
      if (!opened.ok) {
        this.deps.notice(opened.error);
        continue;
      }
      first ??= opened.terminalId.slice('shell-'.length);
    }
    if (first !== undefined) this.place(key, first, TABS_PANE, 'right');
  }

  closeShell(key: string, shellId: string): void {
    const terminalId = shellTerminal(shellId);
    this.deps.terminals.close(terminalId);
    this.shells.delete(terminalId);
    this.previous.delete(shellId);
    this.change(key, (l) => closeShell(l, shellId));
    this.publish();
  }

  show(key: string, tab: string): void {
    this.change(key, (l) => setActive(l, tab));
    this.publish();
  }

  place(key: string, pane: string, target: string, edge: DropEdge): void {
    this.change(key, (l) => placeTerminal(l, pane, target, edge));
    this.publish();
  }

  unplace(key: string, pane: string): void {
    this.change(key, (l) => unplaceTerminal(l, pane));
    this.publish();
  }

  resize(key: string, path: readonly number[], index: number, delta: number): void {
    this.change(key, (l) => resizeLayout(l, path, index, delta));
    this.publish();
  }

  /** Keeps the end of every shell's output, to show again after a restart. */
  async saveTails(): Promise<void> {
    for (const [terminalId, shell] of this.shells) {
      const replay = await this.deps.terminals.replay(terminalId);
      if (replay === undefined) continue;
      const now = await this.deps.screenText(replay.text, replay);
      // What came before the last restart stays, under what this shell has shown since.
      const before = this.previous.get(shell.shellId);
      const text =
        before === undefined
          ? now
          : [...before.split('\n'), ...now.split('\n')].slice(-TAIL_LINES).join('\n');
      this.change(shell.key, (l) => shellTail(l, shell.shellId, text));
    }
  }

  /** Writes the layouts now: the app is about to stop. */
  async flush(): Promise<void> {
    this.deps.timers.clear(this.saveTimer);
    this.saveTimer = undefined;
    await this.deps.layouts.save(this.layouts);
  }

  view(): WorkspaceView {
    const instances: Record<string, InstanceTerminals> = {};
    const keys = new Set([...this.layouts.map((l) => l.instanceId), ...this.sessions.keys()]);
    const launches: LaunchView[] = [];
    for (const key of keys) {
      const session = this.sessions.get(key);
      if (session?.launchLabel !== undefined) {
        launches.push({
          instanceId: key,
          terminalId: session.terminalId,
          running: session.running,
          label: session.launchLabel,
          choice: session.launchChoice ?? {},
        });
        continue;
      }
      const layout = layoutOf(this.layouts, key);
      instances[key] = {
        ...(session
          ? {
              session: {
                terminalId: session.terminalId,
                running: session.running,
                ready: session.ready,
              },
            }
          : {}),
        shells: layout.shells.map((s) => {
          const terminalId = shellTerminal(s.id);
          const previous = this.previous.get(s.id);
          return {
            id: s.id,
            terminalId,
            ...(s.name !== undefined ? { name: s.name } : {}),
            ...(s.ssh !== undefined ? { ssh: s.ssh } : {}),
            cwd: s.cwd,
            running: this.shells.get(terminalId)?.running === true,
            ...(previous !== undefined ? { previous } : {}),
          };
        }),
        active: layout.active,
        ...(layout.tree !== undefined ? { tree: layout.tree } : {}),
      };
    }
    return { instances, launches };
  }

  /** Output before the hooks say the agent is up: drawn, then quiet, counts as ready. */
  private agentOutput(terminalId: string, data: string): void {
    for (const session of this.sessions.values()) {
      if (session.terminalId !== terminalId) continue;
      if (session.ready) return;
      const at = data.indexOf(AGENT_MARK);
      if (at >= 0) session.agentStarted = true;
      const drawn = at >= 0 ? data.slice(at + AGENT_MARK.length) : data;
      if (!session.agentStarted || drawn === '') return;
      this.deps.timers.clear(session.quietTimer);
      session.quietTimer = this.deps.timers.set(() => {
        session.quietTimer = undefined;
        if (!session.running || session.ready) return;
        this.markReady(session);
        this.publish();
      }, AGENT_QUIET_MS);
      return;
    }
  }

  /** The distribution's name when this side is a WSL distribution that does not run. */
  private async stoppedDistro(
    environment: { readonly kind: string; readonly distro?: string } | undefined,
  ): Promise<string | undefined> {
    if (environment?.kind !== 'wsl' || environment.distro === undefined) return undefined;
    const wanted = environment.distro.toLowerCase();
    const running = await this.deps.runningDistros();
    if (running === undefined) return undefined;
    return running.some((d) => d.toLowerCase() === wanted) ? undefined : environment.distro;
  }

  /** Opening a terminal in a stopped distribution starts it: the user is told why it takes long. */
  private async announceStart(environment: string | undefined): Promise<void> {
    const distro = await this.stoppedDistro(
      environment === undefined ? undefined : parseEnvironment(environment),
    );
    if (distro !== undefined) this.deps.notice({ key: 'wsl.starting', params: { distro } });
  }

  /** Whether a line typed now reaches the agent waiting in this session's terminal. */
  canType(key: string): boolean {
    const session = this.sessions.get(key);
    return session?.running === true && session.ready && !session.unsent;
  }

  /** A message typed at the agent's prompt, then sent apart, so it is not read as a paste. */
  typeLine(key: string, line: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    session.gate.write(line);
    this.deps.timers.set(() => {
      session.gate.write('\r');
    }, SUBMIT_DELAY_MS);
  }

  private markReady(session: Session): void {
    this.deps.timers.clear(session.quietTimer);
    delete session.quietTimer;
    session.ready = true;
    session.gate.ready();
  }

  private remember(instances: readonly InstanceView[]): void {
    this.views = new Map(instances.map((i) => [i.key, i]));
  }

  private async openSession(key: string, launch: Launch): Promise<Outcome> {
    if (this.sessions.get(key)?.running === true) {
      return { ok: false, error: { key: 'error.session-open' } };
    }
    const program = this.deps.programs.session(launch);
    if (!program.ok) return program;
    const terminalId = sessionTerminal(key);
    // An ended session terminal of the same instance gives way to the new one.
    if (this.sessions.has(key)) this.deps.terminals.close(terminalId);
    // The command line marks where the agent's output starts.
    const marked = { ...program.program, env: { ...program.program.env, [AGENT_MARK_ENV]: '1' } };
    const opened = await this.deps.terminals.open(terminalId, this.spec(marked));
    if (!opened.ok) {
      return { ok: false, error: { key: 'error.terminal', params: { reason: opened.error } } };
    }
    const gate = new InputGate({
      send: (data) => {
        this.deps.terminals.write(terminalId, data);
      },
      failed: (seconds) => {
        this.deps.notice({ key: 'error.not-ready', params: { seconds } });
      },
      timers: this.deps.timers,
    });
    this.sessions.set(key, {
      terminalId,
      gate,
      running: true,
      ready: false,
      unsent: false,
      agentStarted: false,
    });
    return { ok: true };
  }

  private async startShell(
    key: string,
    shellId: string,
    environment: { kind: string; distro?: string },
    cwd: string,
    ssh?: string,
  ): Promise<Outcome> {
    const side = environment.kind === 'wsl' ? `wsl:${environment.distro ?? ''}` : 'host';
    if (ssh !== undefined && !isSshDestination(ssh))
      return { ok: false, error: { key: 'error.gone' } };
    const program =
      ssh !== undefined ? this.deps.programs.ssh(side, ssh) : this.deps.programs.shell(side, cwd);
    const terminalId = shellTerminal(shellId);
    const opened = await this.deps.terminals.open(terminalId, this.spec(program));
    if (!opened.ok) {
      return { ok: false, error: { key: 'error.terminal', params: { reason: opened.error } } };
    }
    this.shells.set(terminalId, {
      key,
      shellId,
      running: true,
      ...(ssh !== undefined ? { ssh } : {}),
    });
    return { ok: true };
  }

  private spec(program: Program): TerminalSpec {
    return {
      file: program.file,
      args: program.args,
      cwd: program.cwd,
      ...(program.env ? { env: program.env } : {}),
      cols: COLS,
      rows: ROWS,
    };
  }

  private change(key: string, update: (layout: TerminalLayout) => TerminalLayout): void {
    const before = this.layouts.find((l) => l.instanceId === key);
    const after = update(before ?? emptyLayout(key));
    if (after === before) return;
    this.layouts = withLayout(this.layouts, after);
    this.save();
  }

  private save(): void {
    this.saveTimer ??= this.deps.timers.set(() => {
      this.saveTimer = undefined;
      void this.deps.layouts.save(this.layouts);
    }, SAVE_DELAY_MS);
  }

  private publish(): void {
    this.deps.push(this.view());
  }
}
