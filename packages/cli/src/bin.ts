#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

import { FileStore, hostGit, resolveDataDir } from '@dranops/node';

import { run } from './index.js';

const cwd = process.cwd();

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
});
