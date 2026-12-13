// Runs the bundled command line without a terminal, for an action that ends at
// once (sleep, archive, forget): one implementation of each action, the same
// as `dranops <action>` typed by the user.

import { execFile } from 'node:child_process';

import type { Message, Outcome } from '../shared/contract.js';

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

/** The command line's exit code for a refusal that only --force overcomes. */
const FORCE_NEEDED = 3;

/** The lines of a refusal between its first line and the one that says how to force. */
function details(stderr: string): string {
  return stderr.trimEnd().split(/\r?\n/).slice(1, -1).join('\n');
}

export function runCli(
  access: CliAccess,
  args: readonly string[],
  timeoutMs = 60_000,
): Promise<Outcome> {
  return runCliOutput(access, args, timeoutMs).then((result) =>
    result.ok
      ? { ok: true }
      : { ok: false, error: result.error, ...(result.force ? { force: true } : {}) },
  );
}

/** Runs the command line and gives what it printed, or why it refused. */
export function runCliOutput(
  access: CliAccess,
  args: readonly string[],
  timeoutMs = 60_000,
): Promise<{ ok: true; out: string } | { ok: false; error: Message; force?: true }> {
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
        timeout: timeoutMs,
      },
      (error, stdout, stderr) => {
        if (error?.code === FORCE_NEEDED) {
          resolve({
            ok: false,
            force: true,
            error: { key: 'error.uncommitted', params: { changes: details(stderr) } },
          });
          return;
        }
        resolve(
          error
            ? {
                ok: false,
                error: { key: 'error.command', params: { reason: refusal(stderr, stdout) } },
              }
            : { ok: true, out: stdout },
        );
      },
    );
  });
}
