import { execFile } from 'node:child_process';
import path from 'node:path';

export interface RunOptions {
  /** Resolve with stdout even when the program exits with an error code. */
  readonly acceptFailure?: boolean;
}

/** Runs a program and resolves with its stdout, or undefined when it fails. */
export type Runner = (
  program: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<string | undefined>;

export const execRunner: Runner = (program, args, options) =>
  new Promise((resolve) => {
    execFile(program, [...args], { windowsHide: true }, (error, stdout) => {
      // A program that could not start at all has no exit code: always a failure.
      const started = typeof error?.code === 'number';
      resolve(!error || (options?.acceptFailure && started) ? stdout : undefined);
    });
  });

/** What Dranops needs to know about a repository when registering a project. */
export interface GitProbe {
  /** Top-level folder of the repository containing `dir`, or undefined outside git. */
  root(dir: string): Promise<string | undefined>;
  /** The branch work is based on: origin's default branch, else a local main/master. */
  baseBranch(root: string): Promise<string | undefined>;
}

export function hostGit(run: Runner = execRunner): GitProbe {
  return {
    async root(dir) {
      const out = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
      // git prints forward slashes on Windows; normalise to the platform's form.
      return out?.trim() ? path.resolve(out.trim()) : undefined;
    },
    async baseBranch(root) {
      const remoteHead = await run('git', [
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
        const found = await run('git', [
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
