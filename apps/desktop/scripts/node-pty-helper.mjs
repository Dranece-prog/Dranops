// node-pty 1.1.0 publishes its macOS `spawn-helper` without the execute bit,
// so every pseudo-terminal fails with "posix_spawnp failed". Runs after
// install (and so before packaging): gives the helpers that bit back.

import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

if (process.platform !== 'win32') {
  let root;
  try {
    root = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  } catch {
    // Not installed (yet): nothing to fix.
  }
  const prebuilds = root === undefined ? undefined : path.join(root, 'prebuilds');
  if (prebuilds !== undefined && existsSync(prebuilds)) {
    for (const folder of readdirSync(prebuilds)) {
      const helper = path.join(prebuilds, folder, 'spawn-helper');
      if (!existsSync(helper)) continue;
      chmodSync(helper, statSync(helper).mode | 0o111);
      console.log(`node-pty: ${path.join(folder, 'spawn-helper')} made executable`);
    }
  }
}
