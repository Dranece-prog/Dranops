import { execFile } from 'node:child_process';
import path from 'node:path';

export interface RunOptions {
  /** Resolve with stdout even when the program exits with an error code. */
  readonly acceptFailure?: boolean;
  /** How stdout is encoded; wsl.exe writes its own messages in UTF-16. */
  readonly encoding?: 'utf8' | 'utf16le';
  /** Kill the program and fail after this many milliseconds. */
  readonly timeoutMs?: number;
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
    };
    execFile(program, [...args], settings, (error, stdout) => {
      // A program that could not start, or was killed on timeout, has no exit code: a failure.
      const started = typeof error?.code === 'number' && error.killed !== true;
      const text = stdout.toString(options?.encoding ?? 'utf8');
      resolve(!error || (options?.acceptFailure && started) ? text : undefined);
    });
  });

/** What Dranops needs to know about a repository when registering a project. */
export interface GitProbe {
  /** Top-level folder of the repository containing `dir`, or undefined outside git. */
  root(dir: string): Promise<string | undefined>;
  /** The branch work is based on: origin's default branch, else a local main/master. */
  baseBranch(root: string): Promise<string | undefined>;
}

/** Git reached through a command prefix, with a way to normalise the root it prints. */
function gitProbe(
  git: (args: readonly string[]) => Promise<string | undefined>,
  normaliseRoot: (printed: string) => string,
): GitProbe {
  return {
    async root(dir) {
      const out = await git(['-C', dir, 'rev-parse', '--show-toplevel']);
      return out?.trim() ? normaliseRoot(out.trim()) : undefined;
    },
    async baseBranch(root) {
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
    },
  };
}

export function hostGit(run: Runner = execRunner): GitProbe {
  // git prints forward slashes on Windows; normalise to the platform's form.
  return gitProbe(
    (args) => run('git', args),
    (printed) => path.resolve(printed),
  );
}

/**
 * Git inside a WSL distribution, run there rather than through the UNC path
 * (faster, and its ownership checks see the real Linux owner).
 */
export function wslGit(distro: string, run: Runner = execRunner): GitProbe {
  return gitProbe(
    (args) => run('wsl.exe', ['-d', distro, '-e', 'git', ...args]),
    (printed) => printed,
  );
}
