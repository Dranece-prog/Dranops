import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { agentArguments, sessionSettings, userStatusLine } from '@dranops/agent-claude';
import { fail, ok } from '@dranops/core';
import { findAgentExecutable, runInTerminal, writeFileAtomic } from '@dranops/node';

import type { Context } from './context.js';

const read = (file: string): Promise<string | undefined> =>
  fsp.readFile(file, 'utf8').catch(() => undefined);

const script = (name: string): string =>
  fileURLToPath(import.meta.resolve(`@dranops/hooks/${name}`));

/** Git for Windows' bash, which the agent CLI uses to run commands there. */
async function gitBash(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;
  const candidates = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH,
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
  ];
  for (const file of candidates) {
    if (file && (await fsp.stat(file).catch(() => undefined))?.isFile()) return file;
  }
  return undefined;
}

/** Regenerated at every launch, so paths always match this installation. */
async function writeSessionSettings(dataFolder: string, cwd: string): Promise<string> {
  const line = userStatusLine([
    await read(path.join(os.homedir(), '.claude', 'settings.json')),
    await read(path.join(cwd, '.claude', 'settings.json')),
    await read(path.join(cwd, '.claude', 'settings.local.json')),
  ]);
  const bash = await gitBash();
  const settings = sessionSettings({
    node: process.execPath,
    eventScript: script('session-event.mjs'),
    statusScript: script('status-line.mjs'),
    dataFolder,
    ...(line !== undefined ? { userStatusLine: line } : {}),
    ...(bash !== undefined ? { bash } : {}),
  });
  const file = path.join(dataFolder, 'session-settings.json');
  await fsp.mkdir(dataFolder, { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify(settings, null, 2)}\n`);
  return file;
}

/** Launches the agent CLI of this machine, with Dranops' hooks added. */
export function hostLaunch(dataFolder: string): Context['launch'] {
  return async (request, where) => {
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
      const settingsFile = await writeSessionSettings(dataFolder, where.cwd);
      const env = { ...process.env, DRANOPS_INSTANCE: where.instanceId };
      const args = agentArguments({ ...request, settingsFile });
      return ok(await runInTerminal(program, args, { cwd: where.cwd, env }));
    } catch (error) {
      return fail(`Could not start the agent CLI: ${(error as Error).message}`);
    }
  };
}
