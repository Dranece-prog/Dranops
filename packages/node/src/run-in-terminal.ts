import { spawn } from 'node:child_process';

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
    child.once('exit', (code) => {
      restore();
      resolve(code ?? 1);
    });
  });
}
