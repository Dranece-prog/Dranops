// Runs the bundled command line without a terminal, for an action that ends at
// once (sleep, archive, forget): one implementation of each action, the same
// as `dranops <action>` typed by the user.

import { execFile } from 'node:child_process';

import type { Outcome } from '../shared/contract.js';

export interface CliAccess {
  /** Node.js found on the PATH; undefined when there is none. */
  readonly node: string | undefined;
  readonly cli: string;
  /** Set when the user chose the data folder: passed on. */
  readonly dataDir?: string;
}

/** The line that says why: the command line's last error line, else its last line. */
export function refusal(stderr: string, stdout: string): string {
  const last = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .at(-1);
  return last(stderr) ?? last(stdout) ?? 'no message';
}

export function runCli(access: CliAccess, args: readonly string[]): Promise<Outcome> {
  const node = access.node;
  if (node === undefined) return Promise.resolve({ ok: false, error: { key: 'error.no-node' } });
  return new Promise((resolve) => {
    execFile(
      node,
      [access.cli, ...args],
      {
        env: {
          ...process.env,
          ...(access.dataDir !== undefined ? { DRANOPS_DATA_DIR: access.dataDir } : {}),
        },
        windowsHide: true,
        timeout: 60_000,
      },
      (error, stdout, stderr) => {
        resolve(
          error
            ? {
                ok: false,
                error: { key: 'error.command', params: { reason: refusal(stderr, stdout) } },
              }
            : { ok: true },
        );
      },
    );
  });
}
