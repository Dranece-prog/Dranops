import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  agentArguments,
  PROBE_ARGUMENTS,
  sessionSettings,
  toolServerConfig,
  userStatusLine,
} from '@dranops/agent-claude';
import {
  AGENT_MARK,
  AGENT_MARK_ENV,
  fail,
  ok,
  toMntPath,
  toWslUnc,
  type LaunchRequest,
  type Result,
  TOOLS,
} from '@dranops/core';
import {
  execRunner,
  hostAgentProgram,
  runInTerminal,
  toolEndpoint,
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

/** How the agent CLI's side reaches Dranops' tool bridge. */
interface ToolPlace {
  readonly node: string;
  readonly bridge: string;
  readonly endpoint: string;
  /** A file of the data folder, as that side's Node.js reads it. */
  readonly toolsFile: (file: string) => string;
}

/**
 * The tool list, regenerated at every launch so it matches this installation,
 * and the instance's tool-server configuration; returns the configuration file.
 */
export async function writeToolFiles(
  dataFolder: string,
  instanceId: string,
  place: ToolPlace,
): Promise<string> {
  const toolsFile = path.join(dataFolder, 'tools.json');
  await fsp.mkdir(path.join(dataFolder, 'tools'), { recursive: true });
  await writeFileAtomic(toolsFile, `${JSON.stringify(TOOLS, null, 2)}\n`);
  const file = path.join(dataFolder, 'tools', `${instanceId}.json`);
  const config = toolServerConfig({
    node: place.node,
    bridge: place.bridge,
    endpoint: place.endpoint,
    toolsFile: place.toolsFile(toolsFile),
    instanceId,
  });
  await writeFileAtomic(file, `${JSON.stringify(config, null, 2)}\n`);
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
  // The bridge opens a Windows named pipe: it runs with Windows' Node.js, which
  // WSL starts from its /mnt path, and reads Windows paths itself.
  const mcpConfig = await writeToolFiles(dataFolder, where.instanceId, {
    node: fromWsl(process.execPath),
    bridge: hookScript('tool-bridge.mjs'),
    endpoint: toolEndpoint(dataFolder),
    toolsFile: (file) => file,
  });
  const args = agentArguments({
    ...request,
    settingsFile: fromWsl(settingsFile),
    mcpConfig: fromWsl(mcpConfig),
  });
  const command = wslAgentCommand({ distro, cwd: where.cwd, agent: tools.agent, args });
  const env = wslEnvironment(agentEnvironment(process.env), where.instanceId);
  if (request.nonInteractive !== true) await markAgentStart(process.env, writeOut);
  return runInTerminal(command.program, command.args, {
    cwd: os.homedir(),
    env,
    detached: request.nonInteractive === true,
    ...(where.stop !== undefined ? { signal: where.stop } : {}),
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
      const mcpConfig = await writeToolFiles(dataFolder, where.instanceId, {
        node: process.execPath,
        bridge: hookScript('tool-bridge.mjs'),
        endpoint: toolEndpoint(dataFolder),
        toolsFile: (file) => file,
      });
      const args = agentArguments({ ...request, settingsFile, mcpConfig });
      if (request.nonInteractive !== true) await markAgentStart(process.env, writeOut);
      return ok(
        await runInTerminal(program, args, {
          cwd: where.cwd,
          env,
          detached: request.nonInteractive === true,
          ...(where.stop !== undefined ? { signal: where.stop } : {}),
        }),
      );
    } catch (error) {
      return fail(`Could not start the agent CLI: ${(error as Error).message}`);
    }
  };
}

/**
 * The quota probe: one short non-interactive run of the agent CLI on this
 * machine; what it printed. A disposable process, killed after two minutes.
 * It runs in one empty folder kept for it: the agent CLI makes a folder of
 * its own for each folder it runs in, so a new one each time would leave a
 * new empty folder there each time (docs/validation/v12.md).
 */
export async function probeQuotas(): Promise<Result<string>> {
  const program = await hostAgentProgram();
  if (program === undefined) {
    return fail('The agent CLI "claude" is not on the PATH (or set DRANOPS_AGENT_PATH).');
  }
  const folder = path.join(os.tmpdir(), 'dranops-quota-probe');
  await fsp.mkdir(folder, { recursive: true });
  let stderr = '';
  const out = await execRunner(program, PROBE_ARGUMENTS, {
    cwd: folder,
    env: agentEnvironment(process.env),
    timeoutMs: 120_000,
    onError: (text) => {
      stderr = text.trim().split('\n')[0] ?? '';
    },
  });
  if (out === undefined) {
    return fail(`The quota probe failed${stderr !== '' ? `: ${stderr}` : '.'}`);
  }
  return ok(out);
}

/**
 * The folder where the agent CLI reads Linear and Asana: the services' servers
 * are registered there only, and the user's account-wide connectors are off,
 * so the agent sees the workspace signed in to there and no other
 * (docs/validation/v12.md). Made on first use; a settings file the user
 * changed is left as it is.
 */
export async function trackerFolder(dataDir: string): Promise<string> {
  const folder = path.join(dataDir, 'ticket-sources');
  await fsp.mkdir(path.join(folder, '.claude'), { recursive: true });
  const settings = path.join(folder, '.claude', 'settings.local.json');
  try {
    await fsp.writeFile(
      settings,
      `${JSON.stringify({ disableClaudeAiConnectors: true }, null, 2)}\n`,
      {
        flag: 'wx',
      },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return folder;
}

/** Runs the agent CLI on this machine in the reads' folder; what it printed. */
async function inTrackerFolder(
  dataDir: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<Result<string>> {
  const program = await hostAgentProgram();
  if (program === undefined) {
    return fail('The agent CLI "claude" is not on the PATH (or set DRANOPS_AGENT_PATH).');
  }
  let folder: string;
  try {
    folder = await trackerFolder(dataDir);
  } catch (error) {
    return fail(`Could not make the folder of the ticket reads: ${(error as Error).message}`);
  }
  let stderr = '';
  // A read that failed still prints its result, with the reason: kept.
  const out = await execRunner(program, args, {
    cwd: folder,
    env: agentEnvironment(process.env),
    timeoutMs,
    acceptFailure: true,
    onError: (text) => {
      stderr = text.trim().split('\n')[0] ?? '';
    },
  });
  if (out === undefined || out.trim() === '') {
    return fail(`The agent CLI failed${stderr !== '' ? `: ${stderr}` : '.'}`);
  }
  return ok(out);
}

/** A read of Linear or Asana: one non-interactive run, killed after three minutes. */
export function readTracker(dataDir: string, args: readonly string[]): Promise<Result<string>> {
  return inTrackerFolder(dataDir, args, 180_000);
}

/** `claude mcp list` in the reads' folder: no model call, each server's connection checked. */
export function trackerServers(dataDir: string): Promise<Result<string>> {
  return inTrackerFolder(dataDir, ['mcp', 'list'], 60_000);
}
