import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { agentArguments, sessionSettings, userStatusLine } from '@dranops/agent-claude';
import {
  AGENT_MARK,
  AGENT_MARK_ENV,
  fail,
  ok,
  toMntPath,
  toWslUnc,
  type LaunchRequest,
} from '@dranops/core';
import {
  hostAgentProgram,
  runInTerminal,
  wslAgentCommand,
  wslEnvironment,
  wslHome,
  writeFileAtomic,
} from '@dranops/node';

import type { Context, LaunchPlace } from './context.js';

const read = (file: string): Promise<string | undefined> =>
  fsp.readFile(file, 'utf8').catch(() => undefined);

/** A hook script: beside a bundled command line (DRANOPS_HOOKS_DIR), else the package's. */
export const hookScript = (name: string): string => {
  const folder = process.env.DRANOPS_HOOKS_DIR;
  if (folder !== undefined && folder !== '') return path.join(folder, name);
  return fileURLToPath(import.meta.resolve(`@dranops/hooks/${name}`));
};

/** Long enough for what the command line wrote to reach the terminal before the mark. */
const MARK_PAUSE_MS = 50;

/**
 * In a terminal of the desktop app, marks where the agent's output starts: the
 * app reads it to know when the agent has drawn something and waits. Written on
 * its own, after a pause: ConPTY may send an OSC ahead of text written with it.
 */
export async function markAgentStart(
  env: NodeJS.ProcessEnv,
  write: (text: string) => void,
  pauseMs: number = MARK_PAUSE_MS,
): Promise<void> {
  if (env[AGENT_MARK_ENV] !== '1') return;
  await new Promise((resolve) => setTimeout(resolve, pauseMs));
  write(AGENT_MARK);
}

/** The environment the agent CLI gets: the mark request is the command line's only. */
export function agentEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => name !== AGENT_MARK_ENV));
}

const writeOut = (text: string): void => {
  process.stdout.write(text);
};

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

interface SettingsPlace {
  /** Paths as the agent CLI sees them. */
  readonly node: string;
  readonly script: (name: string) => string;
  readonly dataFolder: string;
  /** Settings files that may declare the user's status line, as this process reads them. */
  readonly userSettings: readonly string[];
  readonly bash?: string;
}

/** Regenerated at every launch, so paths always match this installation. */
async function writeSessionSettings(
  dataFolder: string,
  fileName: string,
  place: SettingsPlace,
): Promise<string> {
  const line = userStatusLine(await Promise.all(place.userSettings.map(read)));
  const settings = sessionSettings({
    node: place.node,
    eventScript: place.script('session-event.mjs'),
    statusScript: place.script('status-line.mjs'),
    dataFolder: place.dataFolder,
    ...(line !== undefined ? { userStatusLine: line } : {}),
    ...(place.bash !== undefined ? { bash: place.bash } : {}),
  });
  const file = path.join(dataFolder, fileName);
  await fsp.mkdir(dataFolder, { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify(settings, null, 2)}\n`);
  return file;
}

const projectSettings = (cwd: string): string[] => [
  path.join(cwd, '.claude', 'settings.json'),
  path.join(cwd, '.claude', 'settings.local.json'),
];

/** The Windows path of a file, as programs inside WSL reach it. */
function fromWsl(windowsPath: string): string {
  const mounted = toMntPath(windowsPath);
  if (mounted === undefined) {
    throw new Error(`WSL sessions need Dranops and its data on a drive letter, not ${windowsPath}`);
  }
  return mounted;
}

/** Inside a distribution: its own agent CLI and Node.js, Dranops' files through /mnt. */
async function launchInWsl(
  dataFolder: string,
  request: LaunchRequest,
  where: LaunchPlace & { readonly environment: { readonly kind: 'wsl'; readonly distro: string } },
  tools: NonNullable<LaunchPlace['wsl']>,
): Promise<number> {
  const { distro } = where.environment;
  const unc = (linuxPath: string) => toWslUnc({ distro, linuxPath });
  const home = await wslHome(distro);
  const settingsFile = await writeSessionSettings(
    dataFolder,
    `session-settings-wsl-${distro.replace(/[^A-Za-z0-9.-]/g, '_')}.json`,
    {
      node: tools.node,
      script: (name) => fromWsl(hookScript(name)),
      dataFolder: fromWsl(dataFolder),
      userSettings: [
        ...(home !== undefined ? [path.join(unc(home), '.claude', 'settings.json')] : []),
        ...projectSettings(unc(where.cwd)),
      ],
    },
  );
  const args = agentArguments({ ...request, settingsFile: fromWsl(settingsFile) });
  const command = wslAgentCommand({ distro, cwd: where.cwd, agent: tools.agent, args });
  const env = wslEnvironment(agentEnvironment(process.env), where.instanceId);
  if (request.nonInteractive !== true) await markAgentStart(process.env, writeOut);
  return runInTerminal(command.program, command.args, {
    cwd: os.homedir(),
    env,
    detached: request.nonInteractive === true,
  });
}

/** Launches the agent CLI, on this machine or inside a distribution, with Dranops' hooks added. */
export function hostLaunch(dataFolder: string): Context['launch'] {
  return async (request, where) => {
    try {
      const { environment } = where;
      if (environment.kind === 'wsl') {
        if (where.wsl === undefined) return fail('No agent CLI given for the WSL distribution.');
        return ok(await launchInWsl(dataFolder, request, { ...where, environment }, where.wsl));
      }
      const program = await hostAgentProgram();
      if (program === undefined) {
        return fail('The agent CLI "claude" is not on the PATH (or set DRANOPS_AGENT_PATH).');
      }
      const bash = await gitBash();
      const settingsFile = await writeSessionSettings(dataFolder, 'session-settings.json', {
        node: process.execPath,
        script: hookScript,
        dataFolder,
        userSettings: [
          path.join(os.homedir(), '.claude', 'settings.json'),
          ...projectSettings(where.cwd),
        ],
        ...(bash !== undefined ? { bash } : {}),
      });
      const env = { ...agentEnvironment(process.env), DRANOPS_INSTANCE: where.instanceId };
      const args = agentArguments({ ...request, settingsFile });
      if (request.nonInteractive !== true) await markAgentStart(process.env, writeOut);
      return ok(
        await runInTerminal(program, args, {
          cwd: where.cwd,
          env,
          detached: request.nonInteractive === true,
        }),
      );
    } catch (error) {
      return fail(`Could not start the agent CLI: ${(error as Error).message}`);
    }
  };
}
