import { spawn } from 'node:child_process';

import type { Environment } from '@dranops/core';

/**
 * Runs a program in the current terminal (inherited input and output) and
 * resolves with its exit code. Ctrl+C belongs to that program while it runs.
 */
export function runInTerminal(
  program: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    /** Not the user's terminal: no input, and the output is dropped (a non-interactive run). */
    readonly detached?: boolean;
    /** Ends the program when aborted: a workflow step whose report came. */
    readonly signal?: AbortSignal;
  },
): Promise<number> {
  const ignore = (): void => undefined;
  const previous = process.listeners('SIGINT');
  process.removeAllListeners('SIGINT');
  process.on('SIGINT', ignore);
  const restore = (): void => {
    process.removeListener('SIGINT', ignore);
    for (const listener of previous) process.on('SIGINT', listener);
  };
  return new Promise((resolve, reject) => {
    const { cwd, env, detached } = options;
    const child = spawn(program, [...args], {
      cwd,
      env,
      stdio: detached === true ? 'ignore' : 'inherit',
    });
    child.once('error', (error) => {
      restore();
      reject(error);
    });
    const stop = (): void => {
      child.kill();
    };
    options.signal?.addEventListener('abort', stop, { once: true });
    child.once('exit', (code) => {
      options.signal?.removeEventListener('abort', stop);
      restore();
      // Ended on purpose: as if the user had left it.
      resolve(options.signal?.aborted === true ? 0 : (code ?? 1));
    });
  });
}

const POWERSHELL_EXIT =
  '$dranopsOk = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $dranopsOk) { exit 1 }';

/**
 * How to run a command the user wrote, in the shell of its side: inside a
 * distribution with its login shell's settings, on Windows with PowerShell,
 * elsewhere with sh. A host command gets `cwd` as the folder to start in.
 */
export function shellCommand(
  environment: Environment,
  cwd: string,
  command: string,
  platform: NodeJS.Platform,
): { readonly program: string; readonly args: readonly string[]; readonly cwd?: string } {
  if (environment.kind === 'wsl') {
    return {
      program: 'wsl.exe',
      args: ['-d', environment.distro, '--cd', cwd, '--exec', 'bash', '-lc', command],
    };
  }
  return platform === 'win32'
    ? {
        program: 'powershell.exe',
        // -Command ends with 0 or 1 only: the exit code of a program is given back, on its own line.
        args: [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `${command}\n${POWERSHELL_EXIT}`,
        ],
        cwd,
      }
    : { program: '/bin/sh', args: ['-c', command], cwd };
}
