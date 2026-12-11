#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ClaudeAdapter } from '@dranops/agent-claude';
import { HOST } from '@dranops/core';
import { FileStore, hostGit, hostProcesses, resolveDataDir } from '@dranops/node';

import { run } from './index.js';

const cwd = process.cwd();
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
  git: hostGit(),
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
  agent: new ClaudeAdapter([
    { environment: HOST, dir: path.join(os.homedir(), '.claude'), processes: hostProcesses() },
  ]),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  stopRequested: () => stop,
});
