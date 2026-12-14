#!/usr/bin/env node
// Builds the desktop app from the workspace's TypeScript sources: the window
// (React), the main process (one ES module), the preload script (CommonJS, as
// sandboxed windows need) and the command line the app runs in terminals.

import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { build } from 'vite';

const app = fileURLToPath(new URL('..', import.meta.url));
const repo = path.join(app, '..', '..');
const dist = path.join(app, 'dist');
const source = ['dranops-source', 'node', 'import', 'default'];

/** A Node.js bundle: workspace packages inlined, only Electron left outside. */
function nodeBundle(entry, outDir, fileName, format, extra = {}) {
  return build({
    configFile: false,
    root: app,
    logLevel: 'warn',
    resolve: { conditions: source },
    ssr: { noExternal: true, resolve: { conditions: source, externalConditions: ['node'] } },
    build: {
      ssr: entry,
      outDir,
      emptyOutDir: true,
      target: 'node22',
      sourcemap: true,
      rollupOptions: {
        // node-pty is a native module: loaded from node_modules at run time.
        external: ['electron', 'node-pty'],
        output: { format, entryFileNames: fileName, ...extra },
      },
    },
  });
}

await rm(dist, { recursive: true, force: true });

await build({
  configFile: false,
  root: path.join(app, 'src', 'renderer'),
  base: './',
  logLevel: 'warn',
  plugins: [react()],
  resolve: { conditions: ['dranops-source', 'browser', 'import', 'default'] },
  build: { outDir: path.join(dist, 'renderer'), emptyOutDir: true, sourcemap: true },
});

await nodeBundle('src/main/main.ts', path.join(dist, 'main'), 'main.js', 'es');
await nodeBundle('src/main/pty-process.ts', path.join(dist, 'pty'), 'pty-process.js', 'es');
await nodeBundle('src/preload/preload.ts', path.join(dist, 'preload'), 'preload.cjs', 'cjs');

// The command line, with its hook scripts beside it: it finds them through
// DRANOPS_HOOKS_DIR, set here before anything else runs.
const cli = path.join(dist, 'cli');
await nodeBundle(path.join(repo, 'packages', 'cli', 'src', 'bin.ts'), cli, 'bin.mjs', 'es', {
  banner: [
    "import { dirname as __dranopsDir, join as __dranopsJoin } from 'node:path';",
    "import { fileURLToPath as __dranopsPath } from 'node:url';",
    "process.env.DRANOPS_HOOKS_DIR ??= __dranopsJoin(__dranopsDir(__dranopsPath(import.meta.url)), 'hooks');",
  ].join('\n'),
});
await mkdir(path.join(cli, 'hooks'), { recursive: true });
for (const name of ['session-event.mjs', 'status-line.mjs', 'tool-bridge.mjs']) {
  await cp(path.join(repo, 'packages', 'hooks', name), path.join(cli, 'hooks', name));
}
console.log(`Built the desktop app in ${path.relative(repo, dist)}`);
