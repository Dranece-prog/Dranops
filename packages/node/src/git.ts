import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

import {
  fail,
  ok,
  type BranchInfo,
  type ChangeSummary,
  type SwitchPlan,
  type WorktreePlan,
  type GitState,
  type Result,
} from '@dranops/core';

export interface RunOptions {
  /** Resolve with stdout even when the program exits with an error code. */
  readonly acceptFailure?: boolean;
  /** How stdout is encoded; wsl.exe writes its own messages in UTF-16. */
  readonly encoding?: 'utf8' | 'utf16le';
  /** Kill the program and fail after this many milliseconds. */
  readonly timeoutMs?: number;
  /** The program's whole environment, when it must differ from this process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Called with what the program wrote on stderr when it failed. */
  readonly onError?: (stderr: string) => void;
  /** The folder it runs in; this process's own when absent. */
  readonly cwd?: string;
}

/** Runs a program and resolves with its stdout, or undefined when it fails. */
export type Runner = (
  program: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<string | undefined>;

export const execRunner: Runner = (program, args, options) =>
  new Promise((resolve) => {
    const settings = {
      windowsHide: true,
      encoding: 'buffer' as const,
      timeout: options?.timeoutMs ?? 0,
      ...(options?.env ? { env: options.env as NodeJS.ProcessEnv } : {}),
      ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
    };
    execFile(program, [...args], settings, (error, stdout, stderr) => {
      if (error) options?.onError?.(stderr.toString('utf8'));
      // A program that could not start, or was killed on timeout, has no exit code: a failure.
      const started = typeof error?.code === 'number' && error.killed !== true;
      const text = stdout.toString(options?.encoding ?? 'utf8');
      resolve(!error || (options?.acceptFailure && started) ? text : undefined);
    });
  });

/** What Dranops needs to know about a repository, and the few things it changes in one. */
export interface GitProbe {
  /** Top-level folder of the repository containing `dir`, or undefined outside git. */
  root(dir: string): Promise<string | undefined>;
  /** The branch work is based on: origin's default branch, else a local main/master. */
  baseBranch(root: string): Promise<string | undefined>;
  /** Everything the preflight decides on; undefined when git cannot read the repository. */
  state(root: string): Promise<GitState | undefined>;
  /** Where origin points; undefined without an origin. */
  remoteUrl(root: string): Promise<string | undefined>;
  /** Creates or joins a branch and switches to it. */
  switchTo(root: string, plan: SwitchPlan): Promise<Result<void>>;
  /** Fetches origin. The only call here that uses the network; never run implicitly. */
  fetch(root: string): Promise<Result<void>>;
  /** Creates a worktree of the repository at `place`, with its leading folders. */
  addWorktree(root: string, place: string, plan: WorktreePlan): Promise<Result<void>>;
  /** `git status --porcelain` lines of a worktree; undefined when it is gone. */
  worktreeChanges(place: string): Promise<string[] | undefined>;
  /** Removes a worktree; without `force` git refuses one with changes. */
  removeWorktree(root: string, place: string, force: boolean): Promise<Result<void>>;
  /** The files the branch changed since `base`, and the lines it added; undefined when git cannot say. */
  diff(root: string, base: string): Promise<ChangeSummary | undefined>;
  /** A local clone of `source` at `place`, with its leading folders; it shares the source's objects. */
  clone(source: string, place: string): Promise<Result<void>>;
  /** Removes a clone: only a folder that is the root of a repository. */
  removeClone(place: string): Promise<Result<void>>;
  /** Commits on local branches that no remote branch has, as `<sha> <subject>`; undefined when gone. */
  unpushedCommits(place: string): Promise<string[] | undefined>;
}

/** The added lines of a `git diff --unified=0`, without the file headers. */
export function addedLines(patch: string): string[] {
  return patch
    .split(/\r?\n/)
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
}

const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l !== '');

/** `git status --porcelain=v1` → files with tracked changes, and untracked ones. */
export function parseStatus(out: string): { tracked: number; untracked: number } {
  let tracked = 0;
  let untracked = 0;
  for (const line of lines(out)) {
    if (line.startsWith('!!')) continue;
    if (line.startsWith('??')) untracked++;
    else tracked++;
  }
  return { tracked, untracked };
}

/** What `for-each-ref` is asked to print: the ref, a tab, and how far behind its upstream it is. */
export const REFS_FORMAT = '%(refname)%09%(upstream:track,nobracket)';

/** `git worktree list --porcelain` → every worktree, the project folder first. */
export function parseWorktrees(out: string): { path: string; branch?: string }[] {
  const found: { path: string; branch?: string }[] = [];
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) found.push({ path: line.slice('worktree '.length) });
    const last = found.at(-1);
    if (last && line.startsWith('branch refs/heads/')) {
      last.branch = line.slice('branch refs/heads/'.length);
    }
  }
  return found;
}

/** What `for-each-ref --merged` is asked to print: the ref and its commit. */
export const MERGED_FORMAT = '%(refname)%09%(objectname)';

/**
 * Branches whose every copy (local, origin) is merged into the base and has
 * moved since the base's commit `baseTip`: work that is done. A branch still at
 * the base's commit was just made, not merged.
 */
export function parseMerged(
  out: string,
  baseTip: string,
  branches: readonly BranchInfo[],
): string[] {
  const merged = new Map<string, string>();
  for (const line of lines(out)) {
    const [ref = '', commit = ''] = line.split('\t');
    merged.set(ref, commit);
  }
  const done = (ref: string): boolean => {
    const commit = merged.get(ref);
    return commit !== undefined && commit !== baseTip;
  };
  return branches
    .filter(
      (b) =>
        (b.local || b.remote) &&
        (!b.local || done(`refs/heads/${b.name}`)) &&
        (!b.remote || done(`refs/remotes/origin/${b.name}`)),
    )
    .map((b) => b.name);
}

interface Entry {
  local: boolean;
  remote: boolean;
  behind?: number;
}

/** Local branches and origin's, merged by name, in the order git listed them. */
export function parseRefs(out: string): BranchInfo[] {
  const branches = new Map<string, Entry>();
  const entry = (name: string): Entry => {
    let found = branches.get(name);
    if (!found) {
      found = { local: false, remote: false };
      branches.set(name, found);
    }
    return found;
  };
  for (const line of lines(out)) {
    const [ref = '', track = ''] = line.split('\t');
    if (ref.startsWith('refs/heads/')) {
      const found = entry(ref.slice('refs/heads/'.length));
      found.local = true;
      const behind = /behind (\d+)/.exec(track)?.[1];
      if (behind !== undefined) found.behind = Number(behind);
    } else if (ref.startsWith('refs/remotes/origin/')) {
      const name = ref.slice('refs/remotes/origin/'.length);
      if (name !== 'HEAD') entry(name).remote = true;
    }
  }
  return [...branches].map(([name, e]) => ({
    name,
    local: e.local,
    remote: e.remote,
    ...(e.behind !== undefined ? { behind: e.behind } : {}),
  }));
}

/** Options of one git call; `noPrompt` keeps git from waiting for a password nobody can type. */
interface GitCall extends RunOptions {
  readonly noPrompt?: boolean;
}

/** How a repository is reached: on this machine or inside a distribution. */
interface Side {
  git(args: readonly string[], options?: GitCall): Promise<string | undefined>;
  /** The repository root as git printed it, in this side's own form. */
  normaliseRoot(printed: string): string;
  /** A path git printed relative to the root, made absolute. */
  resolve(root: string, relative: string): string;
  /** Modification times, in milliseconds, of those files that exist. */
  mtimes(paths: readonly string[]): Promise<number[]>;
  /** Removes a folder and all it holds; whether it is gone. */
  removeFolder(folder: string): Promise<boolean>;
}

const firstLine = (text: string): string => lines(text)[0] ?? '';

/** git prints "Preparing worktree…" before the reason it stops. */
const lastLine = (text: string): string => lines(text).at(-1) ?? '';

function gitProbe(side: Side): GitProbe {
  const git = (args: readonly string[], options?: GitCall) => side.git(args, options);
  const baseBranch: GitProbe['baseBranch'] = async (root) => {
    const remoteHead = await git([
      '-C',
      root,
      'symbolic-ref',
      '--quiet',
      '--short',
      'refs/remotes/origin/HEAD',
    ]);
    const fromRemote = remoteHead?.trim().replace(/^origin\//, '');
    if (fromRemote) return fromRemote;
    for (const candidate of ['main', 'master']) {
      const found = await git([
        '-C',
        root,
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${candidate}`,
      ]);
      if (found !== undefined) return candidate;
    }
    return undefined;
  };
  return {
    async root(dir) {
      const out = await git(['-C', dir, 'rev-parse', '--show-toplevel']);
      return out?.trim() ? side.normaliseRoot(out.trim()) : undefined;
    },
    baseBranch,
    async diff(root, base) {
      const range = `${base}...HEAD`;
      const [names, patch] = await Promise.all([
        git(['-C', root, 'diff', '--name-only', range]),
        git(['-C', root, 'diff', '--unified=0', '--no-color', range]),
      ]);
      if (names === undefined || patch === undefined) return undefined;
      return {
        paths: names.split(/\r?\n/).filter((l) => l.trim() !== ''),
        added: addedLines(patch),
      };
    },
    async remoteUrl(root) {
      const out = await git(['-C', root, 'remote', 'get-url', 'origin']);
      const url = out?.trim();
      return url === undefined || url === '' ? undefined : url;
    },
    async state(root) {
      const [head, status, refs, remotes, gitPaths, base, trees] = await Promise.all([
        git(['-C', root, 'symbolic-ref', '--quiet', '--short', 'HEAD']),
        git(['-C', root, 'status', '--porcelain=v1']),
        git([
          '-C',
          root,
          'for-each-ref',
          `--format=${REFS_FORMAT}`,
          'refs/heads',
          'refs/remotes/origin',
        ]),
        git(['-C', root, 'remote']),
        // A clone writes no FETCH_HEAD, but its remote's reflog dates from the clone.
        git([
          '-C',
          root,
          'rev-parse',
          '--git-path',
          'FETCH_HEAD',
          '--git-path',
          'logs/refs/remotes/origin/HEAD',
        ]),
        baseBranch(root),
        git(['-C', root, 'worktree', 'list', '--porcelain']),
      ]);
      if (status === undefined || refs === undefined) return undefined;
      const times = await side.mtimes(lines(gitPaths ?? '').map((p) => side.resolve(root, p)));
      const current = head?.trim();
      const branches = parseRefs(refs);
      let merged: string[] | undefined;
      const baseInfo = branches.find((b) => b.name === base);
      if (base !== undefined && baseInfo) {
        const baseRef = baseInfo.local ? `refs/heads/${base}` : `refs/remotes/origin/${base}`;
        const [tip, mergedOut] = await Promise.all([
          git(['-C', root, 'rev-parse', '--verify', '--quiet', baseRef]),
          git([
            '-C',
            root,
            'for-each-ref',
            `--merged=${baseRef}`,
            `--format=${MERGED_FORMAT}`,
            'refs/heads',
            'refs/remotes/origin',
          ]),
        ]);
        if (tip !== undefined && mergedOut !== undefined) {
          merged = parseMerged(mergedOut, tip.trim(), branches).filter((n) => n !== base);
        }
      }
      return {
        ...(current ? { current } : {}),
        ...parseStatus(status),
        ...(base !== undefined ? { baseBranch: base } : {}),
        hasRemote: lines(remotes ?? '').includes('origin'),
        branches,
        ...(merged !== undefined ? { merged } : {}),
        // The first one is the project folder itself.
        worktrees: parseWorktrees(trees ?? '')
          .slice(1)
          .map((w) => ({ ...w, path: side.normaliseRoot(w.path) })),
        ...(times.length > 0 ? { fetchedAt: new Date(Math.max(...times)).toISOString() } : {}),
      };
    },
    async switchTo(root, plan) {
      const args =
        plan.mode === 'create'
          ? ['switch', '-c', plan.name, plan.from]
          : plan.remoteOnly
            ? ['switch', '-c', plan.name, '--track', `origin/${plan.name}`]
            : ['switch', plan.name];
      let why = '';
      const out = await git(['-C', root, ...args], {
        onError: (stderr) => {
          why = stderr;
        },
      });
      return out === undefined
        ? fail(`Could not switch to ${plan.name}: ${firstLine(why) || 'git refused'}`)
        : ok(undefined);
    },
    async addWorktree(root, place, plan) {
      const args =
        plan.mode === 'create'
          ? ['-b', plan.name, place, plan.from]
          : plan.mode === 'detached'
            ? ['--detach', place, plan.from]
            : plan.remoteOnly
              ? ['--track', '-b', plan.name, place, `origin/${plan.name}`]
              : [place, plan.name];
      let why = '';
      const out = await git(['-C', root, 'worktree', 'add', ...args], {
        onError: (stderr) => {
          why = stderr;
        },
      });
      return out === undefined
        ? fail(`Could not create the worktree ${place}: ${lastLine(why) || 'git refused'}`)
        : ok(undefined);
    },
    async worktreeChanges(place) {
      const out = await git(['-C', place, 'status', '--porcelain=v1']);
      return out === undefined ? undefined : lines(out);
    },
    async clone(source, place) {
      let why = '';
      const out = await git(['clone', '--quiet', '--', source, place], {
        onError: (stderr) => {
          why = stderr;
        },
      });
      return out === undefined
        ? fail(`Could not clone ${source} into ${place}: ${lastLine(why) || 'git refused'}`)
        : ok(undefined);
    },
    async removeClone(place) {
      const top = await git(['-C', place, 'rev-parse', '--show-toplevel']);
      const root = top === undefined ? undefined : side.normaliseRoot(firstLine(top));
      if (root !== side.resolve(place, '.')) {
        return fail(`Not the root of a clone, so nothing was removed: ${place}`);
      }
      return (await side.removeFolder(place))
        ? ok(undefined)
        : fail(`Could not remove the clone ${place}.`);
    },
    async unpushedCommits(place) {
      const out = await git([
        '-C',
        place,
        'log',
        '--format=%h %s',
        '--branches',
        '--not',
        '--remotes',
      ]);
      return out === undefined ? undefined : lines(out);
    },
    async removeWorktree(root, place, force) {
      let why = '';
      const out = await git(
        ['-C', root, 'worktree', 'remove', ...(force ? ['--force'] : []), place],
        {
          onError: (stderr) => {
            why = stderr;
          },
        },
      );
      // Forget worktrees whose folder is already gone, so their branch is free again.
      await git(['-C', root, 'worktree', 'prune']);
      return out === undefined
        ? fail(`Could not remove the worktree ${place}: ${lastLine(why) || 'git refused'}`)
        : ok(undefined);
    },
    async fetch(root) {
      let why = '';
      const out = await git(['-C', root, 'fetch', 'origin'], {
        noPrompt: true,
        timeoutMs: 120_000,
        onError: (stderr) => {
          why = stderr;
        },
      });
      return out === undefined
        ? fail(`Could not fetch: ${firstLine(why) || 'git failed'}`)
        : ok(undefined);
    },
  };
}

const hostMtimes = async (paths: readonly string[]): Promise<number[]> => {
  const times: number[] = [];
  for (const file of paths) {
    const stat = await fsp.stat(file).catch(() => undefined);
    if (stat) times.push(stat.mtimeMs);
  }
  return times;
};

export function hostGit(
  run: Runner = execRunner,
  mtimes: (paths: readonly string[]) => Promise<number[]> = hostMtimes,
): GitProbe {
  return gitProbe({
    git: (args, options) =>
      run(
        'git',
        args,
        options?.noPrompt
          ? { ...options, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }
          : options,
      ),
    // git prints forward slashes on Windows; normalise to the platform's form.
    normaliseRoot: (printed) => path.resolve(printed),
    resolve: (root, relative) => path.resolve(root, relative),
    mtimes,
    removeFolder: (folder) =>
      fsp.rm(folder, { recursive: true, force: true, maxRetries: 3 }).then(
        () => true,
        () => false,
      ),
  });
}

/**
 * Git inside a WSL distribution, run there rather than through the UNC path
 * (faster, and its ownership checks see the real Linux owner).
 */
export function wslGit(distro: string, run: Runner = execRunner): GitProbe {
  return gitProbe({
    git: (args, options) =>
      run(
        'wsl.exe',
        [
          '-d',
          distro,
          '-e',
          ...(options?.noPrompt ? ['env', 'GIT_TERMINAL_PROMPT=0'] : []),
          'git',
          ...args,
        ],
        options,
      ),
    normaliseRoot: (printed) => printed,
    resolve: (root, relative) => path.posix.resolve(root, relative),
    removeFolder: async (folder) =>
      (await run('wsl.exe', ['-d', distro, '-e', 'rm', '-rf', '--', folder])) !== undefined,
    async mtimes(paths) {
      if (paths.length === 0) return [];
      // A missing file makes stat exit with an error but the others are still printed.
      const out = await run('wsl.exe', ['-d', distro, '-e', 'stat', '-c', '%Y %n', ...paths], {
        acceptFailure: true,
      });
      const times: number[] = [];
      for (const line of lines(out ?? '')) {
        const seconds = /^(\d+) /.exec(line)?.[1];
        if (seconds !== undefined) times.push(Number(seconds) * 1000);
      }
      return times;
    },
  });
}
