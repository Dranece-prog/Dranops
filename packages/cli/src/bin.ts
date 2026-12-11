#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { agentArguments, ClaudeAdapter } from '@dranops/agent-claude';
import { fail, HOST, ok } from '@dranops/core';
import {
  FileStore,
  findAgentExecutable,
  runInTerminal,
  hostGit,
  hostProcesses,
  resolveDataDir,
  runningDistros,
  wslGit,
  wslHome,
  wslProcesses,
} from '@dranops/node';

import { agentHomes } from './homes.js';
import { run } from './index.js';

const cwd = process.cwd();
// WSL exists only on a Windows host.
const withWsl = process.platform === 'win32';
const distros = (): Promise<string[]> => (withWsl ? runningDistros() : Promise.resolve([]));
let stop = false;
process.on('SIGINT', () => {
  // A second Ctrl+C exits at once.
  if (stop) process.exit(130);
  stop = true;
});

process.exitCode = await run(process.argv.slice(2), {
  io: {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  store: new FileStore(resolveDataDir()),
  git: (environment) => (environment.kind === 'wsl' ? wslGit(environment.distro) : hostGit()),
  runningDistros: distros,
  now: () => new Date().toISOString(),
  newId: () => randomUUID(),
  cwd,
  // Windows and default macOS file systems ignore letter case.
  rules: { caseInsensitive: process.platform === 'win32' || process.platform === 'darwin' },
  existingFolder: async (p) => {
    const full = path.resolve(cwd, p);
    const stat = await fsp.stat(full).catch(() => undefined);
    return stat?.isDirectory() ? full : undefined;
  },
  agent: new ClaudeAdapter(
    agentHomes(
      { environment: HOST, dir: path.join(os.homedir(), '.claude'), processes: hostProcesses() },
      withWsl
        ? { running: distros, home: (d) => wslHome(d), processes: (d) => wslProcesses(d) }
        : undefined,
    ),
  ),
  launch: async (request, where) => {
    const program =
      process.env.DRANOPS_AGENT_PATH ??
      (await findAgentExecutable('claude', [
        'node_modules',
        '@anthropic-ai',
        'claude-code',
        'bin',
        'claude.exe',
      ]));
    if (program === undefined) {
      return fail('The agent CLI "claude" is not on the PATH (or set DRANOPS_AGENT_PATH).');
    }
    try {
      const env = { ...process.env, DRANOPS_INSTANCE: where.instanceId };
      return ok(await runInTerminal(program, agentArguments(request), { cwd: where.cwd, env }));
    } catch (error) {
      return fail(`Could not start the agent CLI: ${(error as Error).message}`);
    }
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  stopRequested: () => stop,
});
