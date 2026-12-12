import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseVersion } from '@dranops/core';

import { findAgentExecutable } from './executable.js';
import { execRunner, type Runner } from './git.js';

const VERSION_TIMEOUT_MS = 15_000;

/** Where the npm package keeps the agent CLI's binary, behind its `.cmd` shim. */
const AGENT_PACKAGE_BINARY = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'];

/** The agent CLI on this machine: DRANOPS_AGENT_PATH, else the PATH. */
export async function hostAgentProgram(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | undefined> {
  return env.DRANOPS_AGENT_PATH ?? (await findAgentExecutable('claude', AGENT_PACKAGE_BINARY));
}

/** The version a program prints for `--version`; undefined when it cannot be run. */
async function versionOf(
  run: Runner,
  program: string,
  args: readonly string[],
): Promise<string | undefined> {
  const out = await run(program, args, { timeoutMs: VERSION_TIMEOUT_MS });
  return out === undefined ? undefined : parseVersion(out);
}

/** The agent CLI of this machine with its version, when it could be read. */
export async function hostAgentVersion(
  run: Runner = execRunner,
  program?: string,
): Promise<{ path: string; version?: string } | undefined> {
  const found = program ?? (await hostAgentProgram());
  if (found === undefined) return undefined;
  const version = await versionOf(run, found, ['--version']);
  return { path: found, ...(version !== undefined ? { version } : {}) };
}

export async function wslAgentVersion(
  distro: string,
  agent: string,
  run: Runner = execRunner,
): Promise<{ path: string; version?: string }> {
  const version = await versionOf(run, 'wsl.exe', ['-d', distro, '-e', agent, '--version']);
  return { path: agent, ...(version !== undefined ? { version } : {}) };
}

export const hostGitVersion = (run: Runner = execRunner): Promise<string | undefined> =>
  versionOf(run, 'git', ['--version']);

export const wslGitVersion = (
  distro: string,
  run: Runner = execRunner,
): Promise<string | undefined> =>
  versionOf(run, 'wsl.exe', ['-d', distro, '-e', 'git', '--version']);

export interface Scratch {
  readonly path: string;
  readonly remove: () => Promise<void>;
}

/** An empty throw-away folder on this machine. */
export async function hostScratchFolder(): Promise<Scratch> {
  const folder = await fsp.mkdtemp(path.join(os.tmpdir(), 'dranops-verify-'));
  return { path: folder, remove: () => fsp.rm(folder, { recursive: true, force: true }) };
}

/** An empty throw-away folder inside a distribution, on its own file system. */
export async function wslScratchFolder(
  distro: string,
  run: Runner = execRunner,
): Promise<Scratch | undefined> {
  const out = await run('wsl.exe', [
    '-d',
    distro,
    '-e',
    'mktemp',
    '-d',
    '/tmp/dranops-verify-XXXXXX',
  ]);
  const folder = out?.trim();
  if (!folder?.startsWith('/tmp/dranops-verify-')) return undefined;
  return {
    path: folder,
    remove: async () => {
      await run('wsl.exe', ['-d', distro, '-e', 'rm', '-rf', folder]);
    },
  };
}
