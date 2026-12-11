#!/usr/bin/env node
// Runs Prettier on the files tracked by git only, so local untracked notes are
// never checked or rewritten. Usage: node scripts/prettier-tracked.mjs --check|--write

import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const mode = process.argv[2];
if (mode !== '--check' && mode !== '--write') {
  console.error('usage: prettier-tracked.mjs --check|--write');
  process.exit(2);
}

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

const prettierBin = createRequire(import.meta.url).resolve('prettier/bin/prettier.cjs');

// Chunk the list to stay under the Windows command-line length limit.
const CHUNK = 100;
let status = 0;
for (let i = 0; i < files.length; i += CHUNK) {
  const result = spawnSync(
    process.execPath,
    [prettierBin, mode, '--ignore-unknown', ...files.slice(i, i + CHUNK)],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) status = result.status ?? 1;
}
process.exit(status);
