import { execFile } from 'node:child_process';
import path from 'node:path';

/** Runs a program and resolves with its stdout, or undefined when it fails. */
export type Runner = (program: string, args: readonly string[]) => Promise<string | undefined>;

export const execRunner: Runner = (program, args) =>
  new Promise((resolve) => {
    execFile(program, [...args], { windowsHide: true }, (error, stdout) => {
      resolve(error ? undefined : stdout);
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
