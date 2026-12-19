#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { agentHomes, ClaudeAdapter } from '@dranops/agent-claude';
import { HOST, toWslUnc } from '@dranops/core';
import {
  createTextFile,
  listMarkdownFiles,
  replaceTextFile,
  FileStore,
  hostGit,
  findWslAgent,
  folderSize,
  hostAgentVersion,
  localDay,
  readAllStatus,
  readCostLedgers,
  readSessionStatus,
  appendRunLog,
  bringWindowToFront,
  hostGhSide,
  hostGitVersion,
  hostScratchFolder,
  runGh,
  wslGhSide,
  hostProcesses,
  nodeLockOps,
  readSessionEvents,
  removeOldCostLedgers,
  removeOldSessionFiles,
  writeStatusFile,
  resolveDataDir,
  runInTerminal,
  shellCommand,
  runningDistros,
  wslGit,
  wslHome,
  wslAgentVersion,
  wslFolderSize,
  wslGitVersion,
  wslProcesses,
  wslScratchFolder,
} from '@dranops/node';

import { run } from './index.js';
import { hostLaunch, probeQuotas, readTracker, trackerServers } from './launch.js';

const cwd = process.cwd();
const dataDir = resolveDataDir();
// WSL exists only on a Windows host.
const withWsl = process.platform === 'win32';
const distros = (): Promise<string[]> => (withWsl ? runningDistros() : Promise.resolve([]));
const hostGh = hostGhSide();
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
  store: new FileStore(dataDir),
  git: (environment) => (environment.kind === 'wsl' ? wslGit(environment.distro) : hostGit()),
  runningDistros: distros,
  now: () => new Date().toISOString(),
  dayOf: localDay,
  probeQuotas,
  trackerFolder: path.join(dataDir, 'ticket-sources'),
  readTracker: (args) => readTracker(dataDir, args),
  trackerServers: () => trackerServers(dataDir),
  ...(process.platform === 'win32'
    ? { focusWindow: (pid: number) => bringWindowToFront(pid) }
    : {}),
  newId: () => randomUUID(),
  cwd,
  // Windows and default macOS file systems ignore letter case.
  rules: { caseInsensitive: process.platform === 'win32' || process.platform === 'darwin' },
  worktreeRoot: async (environment) => {
    if (environment.kind === 'host') return path.join(dataDir, 'worktrees');
    // On the distribution's own file system: never through a Windows drive.
    const home = await wslHome(environment.distro);
    return home === undefined ? undefined : `${home}/.dranops/worktrees`;
  },
  freeFolder: async (name) => {
    const folder = path.join(dataDir, 'free', name);
    await fsp.mkdir(folder, { recursive: true });
    return folder;
  },
  folderSize: (environment, folder) =>
    environment.kind === 'wsl' ? wslFolderSize(environment.distro, folder) : folderSize(folder),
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
  runVisible: (environment, folder, command) => {
    const run = shellCommand(environment, folder, command, process.platform);
    // A command inside a distribution is placed there by wsl.exe: it starts from home here.
    return runInTerminal(run.program, run.args, {
      cwd: run.cwd ?? os.homedir(),
      env: process.env,
    });
  },
  launch: hostLaunch(dataDir),
  tools: {
    agent: (environment, wslAgent) =>
      environment.kind === 'wsl'
        ? wslAgent === undefined
          ? Promise.resolve(undefined)
          : wslAgentVersion(environment.distro, wslAgent)
        : hostAgentVersion(),
    git: (environment) =>
      environment.kind === 'wsl' ? wslGitVersion(environment.distro) : hostGitVersion(),
    hostNode: process.versions.node,
    scratchFolder: (environment) =>
      environment.kind === 'wsl' ? wslScratchFolder(environment.distro) : hostScratchFolder(),
  },
  gh: (environment, args) =>
    runGh(
      environment.kind === 'wsl' && withWsl ? [hostGh, wslGhSide(environment.distro)] : [hostGh],
      args,
    ),
  wslAgent: (distro) => (withWsl ? findWslAgent(distro) : Promise.resolve(undefined)),
  runLog: (entry) => appendRunLog(dataDir, entry),
  hooks: {
    events: (id) => readSessionEvents(dataDir, id),
    status: (id) => readSessionStatus(dataDir, id),
    allStatus: () => readAllStatus(dataDir),
    costs: () => readCostLedgers(dataDir),
    writeStatus: (file) => writeStatusFile(dataDir, file),
    cleanup: async () => {
      await removeOldSessionFiles(dataDir, Date.now(), 24 * 3600 * 1000);
      await removeOldCostLedgers(dataDir, Date.now(), 90 * 24 * 3600 * 1000);
    },
  },
  definitions: {
    userFolder: async (environment) => {
      if (environment.kind === 'host') return path.join(os.homedir(), '.claude', 'agents');
      if (!(await distros()).includes(environment.distro)) return undefined;
      const home = await wslHome(environment.distro);
      return home === undefined
        ? undefined
        : toWslUnc({ distro: environment.distro, linuxPath: `${home}/.claude/agents` });
    },
    list: listMarkdownFiles,
    create: createTextFile,
    replace: replaceTextFile,
    read: (file) => fsp.readFile(path.resolve(cwd, file), 'utf8').catch(() => undefined),
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  stopRequested: () => stop,
  pid: process.pid,
  isAlive: (pid) => nodeLockOps.isAlive(pid),
});
