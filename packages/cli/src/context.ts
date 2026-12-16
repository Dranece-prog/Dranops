import type {
  AgentAdapter,
  StatusFile,
  SwitchPlan,
  WorktreePlan,
  CollectionSpec,
  Environment,
  GitState,
  HookEvent,
  LaunchRequest,
  PathRules,
  Result,
  RunLogEntry,
  ChangeSummary,
  CostLedger,
  FocusOutcome,
} from '@dranops/core';

export interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export interface Store {
  load<T>(spec: CollectionSpec<T>): Promise<Result<T[]>>;
  /**
   * Changes a collection as one step no other process can interleave with:
   * `change` gets the current items and returns the new ones (the same array to
   * write nothing); if it throws, nothing is written.
   */
  update<T>(
    spec: CollectionSpec<T>,
    change: (items: T[]) => readonly T[] | Promise<readonly T[]>,
  ): Promise<Result<readonly T[]>>;
}

export interface Git {
  root(dir: string): Promise<string | undefined>;
  baseBranch(root: string): Promise<string | undefined>;
  /** What the preflight decides on; undefined when git cannot read the repository. */
  state(root: string): Promise<GitState | undefined>;
  /** Where origin points; undefined without an origin. */
  remoteUrl(root: string): Promise<string | undefined>;
  switchTo(root: string, plan: SwitchPlan): Promise<Result<void>>;
  /** The only call that uses the network; run on request only. */
  fetch(root: string): Promise<Result<void>>;
  addWorktree(root: string, place: string, plan: WorktreePlan): Promise<Result<void>>;
  /** `git status --porcelain` lines of a worktree; undefined when it is gone. */
  worktreeChanges(place: string): Promise<string[] | undefined>;
  removeWorktree(root: string, place: string, force: boolean): Promise<Result<void>>;
  /** A local clone of a repository, its own `.git` sharing the source's objects. */
  clone(source: string, place: string): Promise<Result<void>>;
  /**
   * Removes a clone made with `clone`: only a folder that is the root of a
   * repository, so that a wrong path removes nothing.
   */
  removeClone(place: string): Promise<Result<void>>;
  /** Commits on no branch of the clone's origin, one line each: lost if the clone goes. */
  unpushedCommits(place: string): Promise<string[] | undefined>;
  /** The files the branch changed since `base`, and the lines it added. */
  diff(root: string, base: string): Promise<ChangeSummary | undefined>;
}

/** What was found inside a WSL distribution to run sessions there. */
export interface WslAgentFound {
  readonly agent?: string;
  readonly node?: string;
  readonly nodeMajor?: number;
}

/** Where a launch happens. */
export interface LaunchPlace {
  readonly cwd: string;
  readonly environment: Environment;
  readonly instanceId: string;
  /** Inside a distribution: its agent CLI and the Node.js running Dranops' hooks. */
  readonly wsl?: { readonly agent: string; readonly node: string };
  /** Ends the agent CLI when aborted: the workflow step it ran has reported. */
  readonly stop?: AbortSignal;
}

/** Everything a command touches outside pure logic; replaced by fakes in tests. */
export interface Context {
  readonly io: Io;
  readonly store: Store;
  /** Git where the project lives: on the host, or inside its WSL distribution. */
  readonly git: (environment: Environment) => Git;
  /** Names of the running WSL distributions; empty where WSL does not exist. */
  readonly runningDistros: () => Promise<readonly string[]>;
  readonly now: () => string;
  /** Runs the quota probe, a short non-interactive run of the agent CLI; what it printed. */
  readonly probeQuotas: () => Promise<Result<string>>;
  /**
   * The folder where the agent CLI reads Linear and Asana with its own servers,
   * registered there only (docs/validation/v12.md).
   */
  readonly trackerFolder: string;
  /**
   * Runs the agent CLI in that folder with these arguments, non-interactive;
   * what it printed. Uses the network and some quota: run on request only.
   */
  readonly readTracker: (args: readonly string[]) => Promise<Result<string>>;
  /** What `claude mcp list` prints in that folder: its servers and whether they connect. */
  readonly trackerServers: () => Promise<Result<string>>;
  /**
   * Brings the window showing a process to the front; absent where Dranops
   * cannot do it yet (outside Windows).
   */
  readonly focusWindow?: (pid: number) => Promise<FocusOutcome>;
  /** The day a time falls in, `YYYY-MM-DD`, in the user's time zone. */
  readonly dayOf: (iso: string) => string;
  readonly newId: () => string;
  readonly cwd: string;
  readonly rules: PathRules;
  /**
   * Where the worktrees of a project in this environment go: `<data>/worktrees` on
   * the host, `~/.dranops/worktrees` inside a distribution. Undefined when it
   * cannot be known (a distribution that cannot be reached).
   */
  readonly worktreeRoot: (environment: Environment) => Promise<string | undefined>;
  /** Makes the neutral folder of a session without a project, `<data>/free/<name>`; gives its path. */
  readonly freeFolder: (name: string) => Promise<string>;
  /** Bytes in a folder of that environment; undefined when it cannot be measured. */
  readonly folderSize: (environment: Environment, folder: string) => Promise<number | undefined>;
  /** Resolves a user-given path against `cwd`; undefined when it is not an existing folder. */
  readonly existingFolder: (p: string) => Promise<string | undefined>;
  readonly agent: AgentAdapter;
  /** Runs a user's command in this terminal, in a folder of that side; its exit code. */
  readonly runVisible: (environment: Environment, cwd: string, command: string) => Promise<number>;
  /** Runs the agent CLI in this terminal until the user leaves it. */
  readonly launch: (request: LaunchRequest, where: LaunchPlace) => Promise<Result<number>>;
  /** What is installed where the agent CLI runs; each answer is undefined when not found. */
  readonly tools: {
    /** The agent CLI of this side, with its version when it could be read. */
    readonly agent: (
      environment: Environment,
      wslAgent?: string,
    ) => Promise<{ readonly path: string; readonly version?: string } | undefined>;
    readonly git: (environment: Environment) => Promise<string | undefined>;
    /** Version of the Node.js running Dranops, which runs the hooks on this machine. */
    readonly hostNode: string;
    /** An empty throw-away folder for a verification session. */
    readonly scratchFolder: (
      environment: Environment,
    ) => Promise<{ readonly path: string; readonly remove: () => Promise<void> } | undefined>;
  };
  /**
   * Runs GitHub CLI for a project of this environment, with these arguments:
   * on this machine first, then, for a WSL project, inside its distribution.
   * The only other call that uses the network; run on request only.
   */
  readonly gh: (
    environment: Environment,
    args: readonly string[],
  ) => Promise<Result<{ readonly out: string; readonly side: string }>>;
  /** Looks for the agent CLI and Node.js in a distribution; undefined when it cannot be reached. */
  readonly wslAgent: (distro: string) => Promise<WslAgentFound | undefined>;
  /** Files written by the hooks of the sessions Dranops started. */
  /** Adds a line to the run log, when a job ends. */
  readonly runLog: (entry: RunLogEntry) => Promise<void>;
  readonly hooks: {
    readonly events: (sessionId: string) => Promise<readonly HookEvent[]>;
    /** Cost, context and quota figures the status line left for a session. */
    readonly status: (sessionId: string) => Promise<StatusFile | undefined>;
    /** The figures of every session that left some. */
    readonly allStatus: () => Promise<readonly StatusFile[]>;
    /** Keeps figures as the status line does: the quota probe's. */
    readonly writeStatus: (file: StatusFile) => Promise<void>;
    /** What each session cost over time, as the status line kept it. */
    readonly costs: () => Promise<readonly CostLedger[]>;
    /** Removes the files of sessions silent for a day. */
    readonly cleanup: () => Promise<void>;
  };
  /** The agent CLI's agent definition files. */
  readonly definitions: {
    /** The user's agents folder on that side; undefined when it cannot be reached. */
    readonly userFolder: (environment: Environment) => Promise<string | undefined>;
    /** The `.md` files under a folder, sub-folders included; none when it does not exist. */
    readonly list: (folder: string) => Promise<readonly { file: string; text: string }[]>;
    /** Writes a new file; refuses when it exists. */
    readonly create: (file: string, text: string) => Promise<Result<void>>;
    /** Replaces a file only while it still holds `before`. */
    readonly replace: (file: string, before: string, text: string) => Promise<Result<void>>;
    /** A text file given by the user, resolved against `cwd`; undefined when unreadable. */
    readonly read: (file: string) => Promise<string | undefined>;
  };
  readonly sleep: (ms: number) => Promise<void>;
  /** True once the user asked to stop a long-running command (Ctrl+C). */
  readonly stopRequested: () => boolean;
  /** This process's id: it is recorded on the workflow step it runs. */
  readonly pid: number;
  /** Whether a process still runs. */
  readonly isAlive: (pid: number) => boolean;
}

/** Raised by commands for a refusal the user should read; becomes exit code 1. */
export class CommandError extends Error {}

/**
 * A refusal that only `--force` overcomes, because it would lose uncommitted
 * work; becomes exit code 3, so a caller can ask the user and try again.
 */
export class ForceNeeded extends CommandError {}

/** Raised for wrong usage; becomes exit code 2 with the usage text. */
export class UsageError extends Error {}

export async function loadOrFail<T>(store: Store, spec: CollectionSpec<T>): Promise<T[]> {
  const result = await store.load(spec);
  if (!result.ok) throw new CommandError(result.error);
  return result.value;
}

export async function updateOrFail<T>(
  store: Store,
  spec: CollectionSpec<T>,
  change: (items: T[]) => readonly T[] | Promise<readonly T[]>,
): Promise<readonly T[]> {
  const result = await store.update(spec, change);
  if (!result.ok) throw new CommandError(result.error);
  return result.value;
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new CommandError(result.error);
  return result.value;
}
