#!/usr/bin/env node
// Starts the built desktop app with Electron; extra arguments (--demo) pass through.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import electron from 'electron';

const app = fileURLToPath(new URL('..', import.meta.url));
const child = spawn(String(electron), [app, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
