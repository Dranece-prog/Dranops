import os from 'node:os';
import path from 'node:path';

import {
  decodeCollection,
  encodeCollection,
  fail,
  ok,
  formatEnvironment,
  toWslUnc,
  type WorktreePlan,
  type CollectionSpec,
  type Environment,
  type GitState,
  type HookEvent,
  type LaunchRequest,
  type Result,
  type RunLogEntry,
  type ChangeSummary,
  type SessionFacts,
  type CostLedger,
  type StatusFile,
  type FocusOutcome,
} from '@dranops/core';

import type { Context, Git, LaunchPlace, Store, WslAgentFound } from './context.js';

/** In-memory store that still goes through the real codec, so tests exercise it. */
export class MemoryStore implements Store {
  readonly files = new Map<string, string>();

  load<T>(spec: CollectionSpec<T>): Promise<Result<T[]>> {
    const text = this.files.get(spec.name);
    return Promise.resolve(text === undefined ? ok([]) : decodeCollection(spec, text));
  }

  async update<T>(
    spec: CollectionSpec<T>,
    change: (items: T[]) => readonly T[] | Promise<readonly T[]>,
  ): Promise<Result<readonly T[]>> {
    const loaded = await this.load(spec);
    if (!loaded.ok) return loaded;
    const next = await change(loaded.value);
    if (next !== loaded.value) this.files.set(spec.name, encodeCollection(spec, next));
    return ok(next);
  }
}

/** A folder of an environment as the host sees it: WSL folders through their UNC path. */
function seenFromHost(environment: Environment, folder: string): string {
  return environment.kind === 'wsl'
    ? toWslUnc({ distro: environment.distro, linuxPath: folder })
    : folder;
}

function describePlan(plan: WorktreePlan): string {
  switch (plan.mode) {
    case 'create':
      return `create ${plan.name} from ${plan.from}`;
    case 'join':
      return `join ${plan.name}${plan.remoteOnly ? ' (from origin)' : ''}`;
    case 'detached':
      return `detached at ${plan.from}`;
  }
}

export interface TestContext extends Context {
  /** gh calls, as "<environment>: <arguments>", in order. */
  readonly ghCalls: string[];
  /** The arguments of each read of Linear or Asana by the agent CLI, in order. */
  readonly trackerCalls: string[][];
  /** The processes whose window was asked to the front, in order. */
  readonly focusCalls: number[];
  /** The run log's lines, in order. */
  readonly runs: RunLogEntry[];
  /** Branch changes, worktrees and fetches asked of the fake git, in order. */
  readonly gitCalls: string[];
  /** Free sessions' folders made so far. */
  readonly freeFolders: string[];
  /** Commands run in the terminal, as "<environment> <cwd>: <command>". */
  readonly prepared: string[];
  /** Clone path → its commits on no branch of its origin. */
  readonly unpushed: Map<string, string[]>;
  /** Worktree path → its `git status --porcelain` lines; clean when absent. */
  readonly worktreeChanges: Map<string, string[]>;
  /** Folder → size in bytes, for `worktree list`. */
  readonly folderSizes: Map<string, number>;
  readonly lines: string[];
  readonly errors: string[];
  readonly store: MemoryStore;
  /** Sessions the fake adapter reports; replace to simulate change. */
  sessions: SessionFacts[];
  /** Number of times old hook files were cleaned up. */
  readonly cleanups: () => number;
  /** Throw-away folders removed so far. */
  readonly scratchRemoved: () => string[];
  /** A folder removed behind Dranops' back. */
  readonly forgetFolder: (folder: string) => void;
  /** Changes which WSL distributions are running. */
  readonly setDistros: (running: readonly string[]) => void;
  /** Pretends the agent CLI of a side was updated. */
  readonly setAgentVersion: (environment: string, version: string) => void;
  /** Adds hook events to a session, as its hooks would. */
  readonly emit: (sessionId: string, events: readonly HookEvent[]) => void;
  /** Number of sleeps so far (one per watch refresh). */
  readonly sleeps: () => number;
  /** Launches asked of the agent CLI, in order. */
  /** Agent definition files, by path; changed by the commands. */
  readonly agentFiles: Record<string, string>;
  /** Called on each definition file read, to change the world behind the command's back. */
  onAgentFileRead?: (file: string) => void;
  /** Runs while a launched session is open, as the agent would (a step reporting through the tools). */
  duringLaunch?: (request: LaunchRequest, instanceId: string, stop?: AbortSignal) => Promise<void>;
  /**
   * False: a launch leaves without starting its session, as when the user does
   * not trust the folder; no SessionStart event is left. True by default.
   */
  sessionStarts?: boolean;
  /** Processes still running, this one included. */
  readonly alive: Set<number>;
  readonly launches: {
    request: LaunchRequest;
    cwd: string;
    instanceId: string;
    environment: Environment;
    wsl?: LaunchPlace['wsl'];
  }[];
}

export interface TestSetup {
  /** Existing folders (absolute). */
  readonly folders?: readonly string[];
  /** "<environment> <folder>" → repository root, e.g. "host /work/api". */
  readonly repos?: Readonly<Record<string, string>>;
  /** "<environment> <root>" → base branch. */
  readonly branches?: Readonly<Record<string, string>>;
  /** "<environment> <root>" → what git says about that repository; none: unreadable. */
  readonly gitStates?: Readonly<Record<string, GitState>>;
  /** "<environment> <root>" → the URL of its origin. */
  readonly remotes?: Readonly<Record<string, string>>;
  /** "<environment> <root> <base>" → what the branch changed since its base. */
  readonly diffs?: Readonly<Record<string, ChangeSummary>>;
  /**
   * gh's answers by its arguments joined with spaces: what it prints, or why
   * it fails. Arguments it was not given an answer for fail.
   */
  readonly gh?: Readonly<Record<string, string | { readonly error: string }>>;
  /** "<environment> <root>" → why a switch or a fetch there fails. */
  readonly gitFailures?: Readonly<Record<string, string>>;
  /** Running WSL distributions. */
  readonly distros?: readonly string[];
  readonly sessions?: SessionFacts[];
  /** Watch loops stop after this many refreshes. */
  readonly watchRefreshes?: number;
  /** Milliseconds the clock moves at each sleep (0: a fixed clock). */
  readonly clockStep?: number;
  /** Called after each sleep with the number of sleeps so far, to change the world. */
  readonly onSleep?: (sleeps: number, ctx: TestContext) => void;
  /** What each distribution has to run sessions; unknown distributions cannot be reached. */
  readonly wslAgents?: Readonly<Record<string, WslAgentFound>>;
  /** "<environment>" → the agent CLI found there. */
  readonly agents?: Readonly<Record<string, { path: string; version?: string }>>;
  /** "<environment>" → git's version. */
  readonly gitVersions?: Readonly<Record<string, string>>;
  /** Version of the Node.js running Dranops. */
  readonly nodeVersion?: string;
  /** Events a verification session writes, in order (all of them by default). */
  readonly verifyEvents?: readonly string[];
  /** Status-line figures per session id. */
  readonly statusFiles?: Readonly<Record<string, StatusFile>>;
  readonly costLedgers?: readonly CostLedger[];
  /** What the quota probe prints, or why it fails. */
  readonly probeStream?: string | Error;
  /**
   * What the agent CLI prints when it reads Linear or Asana, or why the run
   * fails, by service; read at each call, so a test may change it between two.
   * A service without an answer fails.
   */
  readonly trackers?: Readonly<Record<string, string | Error>>;
  /** `claude mcp list` in the folder of those reads, or why it fails. */
  readonly trackerServers?: string | Error;
  /** What bringing a window to the front gives; none: the system cannot. */
  readonly focus?: FocusOutcome;
  /** Hook events per session id. */
  readonly events?: Readonly<Record<string, readonly HookEvent[]>>;
  /** Makes every launch fail with this message. */
  readonly launchError?: string;
  /** Exit code of the launched agent CLI (0 by default). */
  readonly launchExit?: number;
  /** Exit code of the commands run in the terminal (0 by default). */
  readonly prepareExit?: number;
  /** Agent definition files present at the start, by path. */
  readonly agentFiles?: Readonly<Record<string, string>>;
}

/** A context made of fakes, with a fixed clock at 2026-01-01T00:00:00Z. */
export function testContext({
  folders = [],
  repos = {},
  branches = {},
  gitStates = {},
  diffs = {},
  gitFailures = {},
  remotes = {},
  gh = {},
  sessions = [],
  watchRefreshes = 1,
  distros = [],
  launchError,
  launchExit = 0,
  prepareExit = 0,
  events = {},
  clockStep = 0,
  statusFiles = {},
  costLedgers = [],
  probeStream,
  agents = {},
  gitVersions = {},
  nodeVersion = '22.4.0',
  verifyEvents = ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'],
  wslAgents = {},
  onSleep,
  agentFiles = {},
  trackers = {},
  trackerServers = '',
  focus,
}: TestSetup = {}): TestContext {
  const files: Record<string, string> = { ...agentFiles };
  const lines: string[] = [];
  const errors: string[] = [];
  let ids = 0;
  let sleeps = 0;
  let cleanups = 0;
  let scratchMade = 0;
  let runningNow = [...distros];
  // Folders that exist, as the host sees them; worktrees come and go.
  const known = new Set(folders);
  const freeFolders: string[] = [];
  // Answers are keyed by "<environment> <path>", e.g. "host /work/api" or "wsl:Ubuntu /home/user/app".
  const git = (environment: Environment): Git => {
    const env = formatEnvironment(environment);
    return {
      root: (dir) => Promise.resolve(repos[`${env} ${dir}`]),
      baseBranch: (root) => Promise.resolve(branches[`${env} ${root}`]),
      state: (root) => Promise.resolve(gitStates[`${env} ${root}`]),
      remoteUrl: (root) => Promise.resolve(remotes[`${env} ${root}`]),
      diff: (root, base) => Promise.resolve(diffs[`${env} ${root} ${base}`]),
      switchTo: (root, plan) => {
        const failure = gitFailures[`${env} ${root}`];
        if (failure !== undefined) return Promise.resolve(fail(failure));
        gitCalls.push(`${env} ${root}: ${describePlan(plan)}`);
        return Promise.resolve(ok(undefined));
      },
      addWorktree: (root, place, plan) => {
        const failure = gitFailures[`${env} ${root}`];
        if (failure !== undefined) return Promise.resolve(fail(failure));
        gitCalls.push(`${env} ${root}: worktree add ${place} ${describePlan(plan)}`);
        known.add(seenFromHost(environment, place));
        return Promise.resolve(ok(undefined));
      },
      worktreeChanges: (place) =>
        Promise.resolve(
          known.has(seenFromHost(environment, place))
            ? [...(worktreeChanges.get(place) ?? [])]
            : undefined,
        ),
      clone: (source, place) => {
        const failure = gitFailures[`${env} ${source}`];
        if (failure !== undefined) return Promise.resolve(fail(failure));
        gitCalls.push(`${env} ${source}: clone ${place}`);
        known.add(seenFromHost(environment, place));
        return Promise.resolve(ok(undefined));
      },
      removeClone: (place) => {
        gitCalls.push(`${env}: remove clone ${place}`);
        known.delete(seenFromHost(environment, place));
        return Promise.resolve(ok(undefined));
      },
      unpushedCommits: (place) =>
        Promise.resolve(
          known.has(seenFromHost(environment, place))
            ? [...(unpushed.get(place) ?? [])]
            : undefined,
        ),
      removeWorktree: (root, place, force) => {
        gitCalls.push(`${env} ${root}: worktree remove ${place}${force ? ' --force' : ''}`);
        known.delete(seenFromHost(environment, place));
        return Promise.resolve(ok(undefined));
      },
      fetch: (root) => {
        const failure = gitFailures[`${env} ${root}`];
        if (failure !== undefined) return Promise.resolve(fail(failure));
        gitCalls.push(`${env} ${root}: fetch`);
        return Promise.resolve(ok(undefined));
      },
    };
  };
  const agentsNow = { ...agents };
  const scratch: string[] = [];
  const eventsNow: Record<string, readonly HookEvent[]> = { ...events };
  const gitCalls: string[] = [];
  const worktreeChanges = new Map<string, string[]>();
  const unpushed = new Map<string, string[]>();
  const prepared: string[] = [];
  const folderSizes = new Map<string, number>();
  const launches: TestContext['launches'] = [];
  const ghCalls: string[] = [];
  const trackerCalls: string[][] = [];
  const focusCalls: number[] = [];
  const runs: RunLogEntry[] = [];
  const ctx: TestContext = {
    launches,
    ghCalls,
    trackerCalls,
    focusCalls,
    ...(focus !== undefined
      ? {
          focusWindow: (pid: number) => {
            focusCalls.push(pid);
            return Promise.resolve(focus);
          },
        }
      : {}),
    trackerFolder: '/data/ticket-sources',
    readTracker: (args) => {
      trackerCalls.push([...args]);
      const tools = args[args.indexOf('--allowedTools') + 1] ?? '';
      const service = tools.startsWith('mcp__linear') ? 'linear' : 'asana';
      const answer = trackers[service];
      if (answer === undefined) return Promise.resolve(fail(`no answer for ${service}`));
      return Promise.resolve(answer instanceof Error ? fail(answer.message) : ok(answer));
    },
    trackerServers: () =>
      Promise.resolve(
        trackerServers instanceof Error ? fail(trackerServers.message) : ok(trackerServers),
      ),
    runs,
    runLog: (entry) => {
      runs.push(entry);
      return Promise.resolve();
    },
    gh: (environment, args) => {
      const joined = args.join(' ');
      ghCalls.push(`${formatEnvironment(environment)}: ${joined}`);
      const answer = gh[joined];
      if (answer === undefined) return Promise.resolve(fail(`gh failed. no answer for ${joined}`));
      return Promise.resolve(
        typeof answer === 'string' ? ok({ out: answer, side: 'Windows' }) : fail(answer.error),
      );
    },
    gitCalls,
    worktreeChanges,
    unpushed,
    prepared,
    runVisible: (environment, cwd, command) => {
      prepared.push(`${formatEnvironment(environment)} ${cwd}: ${command}`);
      return Promise.resolve(prepareExit);
    },
    folderSizes,
    worktreeRoot: (environment) =>
      Promise.resolve(
        environment.kind === 'wsl' ? '/home/user/.dranops/worktrees' : '/data/worktrees',
      ),
    folderSize: (_environment, folder) => Promise.resolve(folderSizes.get(folder)),
    scratchRemoved: () => [...scratch],
    freeFolders,
    freeFolder: (name) => {
      const folder = `/data/free/${name}`;
      freeFolders.push(folder);
      known.add(folder);
      return Promise.resolve(folder);
    },
    setAgentVersion: (environment, version) => {
      const found = agentsNow[environment];
      if (found) agentsNow[environment] = { ...found, version };
    },
    tools: {
      agent: (environment) => Promise.resolve(agentsNow[formatEnvironment(environment)]),
      git: (environment) => Promise.resolve(gitVersions[formatEnvironment(environment)]),
      hostNode: nodeVersion,
      scratchFolder: () => {
        const path = `/tmp/scratch-${String(++scratchMade)}`;
        return Promise.resolve({
          path,
          remove: () => {
            scratch.push(path);
            return Promise.resolve();
          },
        });
      },
    },
    launch: (request, where) => {
      if (launchError !== undefined) return Promise.resolve(fail(launchError));
      if (request.nonInteractive === true) {
        // A verification session leaves its events behind, like the real hooks.
        eventsNow[request.sessionId] = verifyEvents.map((event) => ({
          event,
          ts: '2026-01-01T00:00:00.000Z',
          instance: where.instanceId,
        }));
      } else if (ctx.sessionStarts !== false) {
        // An interactive session that starts leaves its SessionStart, like the real hooks.
        eventsNow[request.sessionId] = [
          ...(eventsNow[request.sessionId] ?? []),
          { event: 'SessionStart', ts: '2026-01-01T00:00:00.000Z', instance: where.instanceId },
        ];
      }
      launches.push({
        request,
        cwd: where.cwd,
        instanceId: where.instanceId,
        environment: where.environment,
        ...(where.wsl ? { wsl: where.wsl } : {}),
      });
      const during = ctx.duringLaunch;
      return during === undefined
        ? Promise.resolve(ok(launchExit))
        : during(request, where.instanceId, where.stop).then(() => ok(launchExit));
    },
    wslAgent: (distro) => Promise.resolve(wslAgents[distro]),
    lines,
    errors,
    sessions,
    sleeps: () => sleeps,
    io: { out: (l) => lines.push(l), err: (l) => errors.push(l) },
    store: new MemoryStore(),
    git,
    emit: (sessionId, more) => {
      eventsNow[sessionId] = [...(eventsNow[sessionId] ?? []), ...more];
    },
    forgetFolder: (folder) => {
      known.delete(folder);
    },
    setDistros: (running) => {
      runningNow = [...running];
    },
    runningDistros: () => Promise.resolve(runningNow),
    now: () => new Date(Date.parse('2026-01-01T00:00:00.000Z') + sleeps * clockStep).toISOString(),
    // Days in UTC keep the tests independent of the machine's time zone.
    dayOf: (iso) => iso.slice(0, 10),
    probeQuotas: () =>
      Promise.resolve(
        probeStream instanceof Error ? fail(probeStream.message) : ok(probeStream ?? ''),
      ),
    newId: () => `id-${String(++ids)}`,
    cwd: '/work',
    rules: { caseInsensitive: false },
    existingFolder: (p) => Promise.resolve(known.has(p) ? p : undefined),
    agent: {
      // Like the real adapter: ended sessions only when asked for.
      snapshot: (options) =>
        Promise.resolve(
          ctx.sessions.filter(
            (f) =>
              options?.endedSince !== undefined ||
              f.alive !== false ||
              options?.include?.includes(f.sessionId) === true,
          ),
        ),
    },
    hooks: {
      events: (id) => Promise.resolve(eventsNow[id] ?? []),
      status: (id) => Promise.resolve(statusFiles[id]),
      allStatus: () => Promise.resolve(Object.values(statusFiles)),
      costs: () => Promise.resolve(costLedgers),
      writeStatus: (file) => {
        statusFiles = { ...statusFiles, [file.session]: file };
        return Promise.resolve();
      },
      cleanup: () => {
        cleanups++;
        return Promise.resolve();
      },
    },
    cleanups: () => cleanups,
    agentFiles: files,
    definitions: {
      userFolder: (environment) =>
        Promise.resolve(
          environment.kind === 'host' ? path.join(os.homedir(), '.claude', 'agents') : undefined,
        ),
      list: (folder) => {
        const found = Object.keys(files)
          .filter((f) => f.startsWith(folder + path.sep))
          .sort()
          .map((file) => ({ file, text: files[file] ?? '' }));
        for (const { file } of found) ctx.onAgentFileRead?.(file);
        return Promise.resolve(found);
      },
      create: (file, text) => {
        if (file in files) return Promise.resolve(fail(`${file} exists already.`));
        files[file] = text;
        return Promise.resolve(ok(undefined));
      },
      replace: (file, before, text) => {
        if (files[file] !== before) {
          return Promise.resolve(
            fail(`${file} changed while it was being edited: nothing was written.`),
          );
        }
        files[file] = text;
        return Promise.resolve(ok(undefined));
      },
      read: (file) => Promise.resolve(files[file]),
    },
    sleep: () => {
      sleeps++;
      onSleep?.(sleeps, ctx);
      return Promise.resolve();
    },
    stopRequested: () => sleeps >= watchRefreshes,
    pid: 4242,
    alive: new Set([4242]),
    isAlive: (pid) => ctx.alive.has(pid),
  };
  return ctx;
}
