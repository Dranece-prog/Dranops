// Opening an agent session in the user's own terminal, through the command line
// (`dranops resume` / `dranops start`), which adds Dranops' hooks and knows WSL.
// The command goes into a small script (a batch file on Windows, an sh script
// elsewhere), so no quoting crosses two programs.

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

/** A word for sh: between single quotes, each one inside written as '\''. */
const shellWord = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** The terminals tried on Linux, the system's chosen one first, and how each runs a program. */
const LINUX_TERMINALS: readonly (readonly [string, readonly string[]])[] = [
  ['x-terminal-emulator', ['-e']],
  ['gnome-terminal', ['--']],
  ['konsole', ['-e']],
  ['xfce4-terminal', ['-x']],
  ['kitty', []],
  ['alacritty', ['-e']],
  ['xterm', ['-e']],
];

export const LINUX_TERMINAL_NAMES = LINUX_TERMINALS.map(([name]) => name);

/** The first terminal found on Linux, running the script; none when no known one is. */
export function linuxTerminalPlan(
  script: string,
  find: (name: string) => string | undefined,
): { readonly program: string; readonly args: readonly string[] } | undefined {
  for (const [name, before] of LINUX_TERMINALS) {
    const program = find(name);
    if (program !== undefined) return { program, args: [...before, script] };
  }
  return undefined;
}

/** The script Terminal.app runs on macOS (a `.command` file) and a Linux terminal runs: sh. */
export function macLauncherScript(options: {
  readonly node: string;
  readonly cli: string;
  readonly args: readonly string[];
  readonly dataDir?: string;
}): string {
  const lines = ['#!/bin/sh'];
  if (options.dataDir !== undefined) {
    lines.push(`export DRANOPS_DATA_DIR=${shellWord(options.dataDir)}`);
  }
  lines.push(`exec ${[options.node, options.cli, ...options.args].map(shellWord).join(' ')}`);
  return `${lines.join('\n')}\n`;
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
  if (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux') {
    return { ok: false, error: { key: 'error.windows-only' } };
  }
  if (platform === 'linux') {
    const found = new Map<string, string>();
    for (const terminal of LINUX_TERMINAL_NAMES) {
      const file = await findAgentExecutable(terminal, []);
      if (file !== undefined) found.set(terminal, file);
    }
    if (linuxTerminalPlan('', (n) => found.get(n)) === undefined) {
      return { ok: false, error: { key: 'error.windows-only' } };
    }
    const node = await findAgentExecutable('node', []);
    if (node === undefined) return { ok: false, error: { key: 'error.no-node' } };
    return openPosixTerminal(access, name, args, node, (script) => {
      const plan = linuxTerminalPlan(script, (n) => found.get(n));
      return plan ?? { program: 'xterm', args: ['-e', script] };
    });
  }
  const node = await findAgentExecutable('node', []);
  if (node === undefined) return { ok: false, error: { key: 'error.no-node' } };
  if (platform === 'darwin') {
    return openPosixTerminal(access, name, args, node, (script) => ({
      program: 'open',
      args: ['-a', 'Terminal', script],
    }));
  }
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

/**
 * macOS and Linux: an executable sh script, opened by Terminal.app (which runs
 * a `.command` file in a new window) or by a Linux terminal.
 */
async function openPosixTerminal(
  access: TerminalAccess,
  name: string,
  args: readonly string[],
  node: string,
  opener: (script: string) => { readonly program: string; readonly args: readonly string[] },
): Promise<Outcome> {
  const folder = path.join(access.dataDir, 'terminals');
  const script = path.join(folder, `${name.replace(/[^A-Za-z0-9-]/g, '_')}.command`);
  try {
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(
      script,
      macLauncherScript({
        node,
        cli: access.cli,
        args,
        ...(access.dataDirFromEnv ? { dataDir: access.dataDir } : {}),
      }),
      { mode: 0o755 },
    );
    // Written before: a file that already existed keeps its old mode otherwise.
    await fsp.chmod(script, 0o755);
    const plan = opener(script);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(plan.program, [...plan.args], { detached: true, stdio: 'ignore' });
      child.once('error', reject);
      // `open` ends at once and says whether it worked; a terminal runs on.
      if (plan.program === 'open') {
        child.once('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`open exited with code ${String(code)}`));
        });
      } else {
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      }
    });
    return { ok: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { key: 'error.terminal', params: { reason } } };
  }
}
