// Opening an agent session in the user's own terminal, through the command line
// (`dranops resume` / `dranops start`), which adds Dranops' hooks and knows WSL.
// The command goes into a small batch file, so no quoting crosses two programs.

import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { findAgentExecutable } from '@dranops/node';

import type { Outcome } from '../shared/contract.js';

export interface TerminalPlan {
  readonly program: string;
  /** Passed as written (Windows): `cmd.exe` parses its own command line. */
  readonly commandLine: string;
}

/** Windows Terminal when it is installed, else a console window of its own. */
export function terminalPlan(script: string, windowsTerminal: string | undefined): TerminalPlan {
  return windowsTerminal !== undefined
    ? {
        program: windowsTerminal,
        commandLine: `-w 0 new-tab --title Dranops cmd.exe /k "${script}"`,
      }
    : { program: 'cmd.exe', commandLine: `/d /c start "Dranops" cmd.exe /k "${script}"` };
}

const quoted = (value: string): string => `"${value.replace(/"/g, '')}"`;

/** The batch file that runs one command of the command line, with the app's data folder. */
export function launcherScript(options: {
  readonly node: string;
  readonly cli: string;
  readonly args: readonly string[];
  readonly dataDir?: string;
}): string {
  // The file is UTF-8: without this, a console on another code page misreads
  // any path holding an accent (a user's name) and the command is not found.
  const lines = ['@echo off', 'chcp 65001 >nul'];
  if (options.dataDir !== undefined) lines.push(`set "DRANOPS_DATA_DIR=${options.dataDir}"`);
  lines.push([options.node, options.cli, ...options.args].map(quoted).join(' '));
  return `${lines.join('\r\n')}\r\n`;
}

export interface TerminalAccess {
  /** The bundled command line (`dist/cli/bin.mjs`), outside the app archive. */
  readonly cli: string;
  readonly dataDir: string;
  /** Set when the user chose the data folder: passed on to the command line. */
  readonly dataDirFromEnv: boolean;
}

/** Runs `dranops <args>` in a new terminal; says why not when it cannot. */
export async function openInTerminal(
  access: TerminalAccess,
  name: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): Promise<Outcome> {
  if (platform !== 'win32') return { ok: false, error: { key: 'error.windows-only' } };
  const node = await findAgentExecutable('node', []);
  if (node === undefined) return { ok: false, error: { key: 'error.no-node' } };
  const windowsTerminal = await findAgentExecutable('wt', []);
  const folder = path.join(access.dataDir, 'terminals');
  const script = path.join(folder, `${name.replace(/[^A-Za-z0-9-]/g, '_')}.cmd`);
  try {
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(
      script,
      launcherScript({
        node,
        cli: access.cli,
        args,
        ...(access.dataDirFromEnv ? { dataDir: access.dataDir } : {}),
      }),
    );
    const plan = terminalPlan(script, windowsTerminal);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(plan.program, [plan.commandLine], {
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: true,
      });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
    return { ok: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { key: 'error.terminal', params: { reason } } };
  }
}
