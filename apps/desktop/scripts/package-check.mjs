#!/usr/bin/env node
// Starts the application electron-builder left unpacked in release/, in demo
// mode, and checks what a build from the repository must give: the window
// shows the demo, and a shell answers through a real pseudo-terminal
// (node-pty, a native module packaged outside the archive).

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron } from '@playwright/test';

const release = fileURLToPath(new URL('../release', import.meta.url));

/** The executable of the unpacked application on this platform. */
function executable() {
  const candidates = {
    win32: [path.join(release, 'win-unpacked', 'Dranops.exe')],
    darwin: ['mac-arm64', 'mac', 'mac-universal'].map((folder) =>
      path.join(release, folder, 'Dranops.app', 'Contents', 'MacOS', 'Dranops'),
    ),
    linux: [path.join(release, 'linux-unpacked', 'dranops')],
  }[process.platform];
  const found = candidates?.find((file) => existsSync(file));
  if (found === undefined) {
    throw new Error(`No unpacked application in ${release}: run npm run package first.`);
  }
  return found;
}

const file = executable();
console.log(`package-check: starting ${path.relative(release, file)}`);
const profile = mkdtempSync(path.join(os.tmpdir(), 'dranops-package-'));
const app = await _electron.launch({
  executablePath: file,
  args: ['--demo'],
  env: { ...process.env, DRANOPS_USER_DATA: profile },
});
try {
  const page = await app.firstWindow();
  await page.waitForSelector('.instances li', { timeout: 60_000 });
  console.log('package-check: the window shows the demo');
  // The demo's terminals are simulated: node-pty is loaded here as the app
  // loads it, from its archive, and runs a real shell.
  const answer = await app.evaluate(async ({ app: electronApp }, windows) => {
    const { createRequire } = process.getBuiltinModule('node:module');
    const { join } = process.getBuiltinModule('node:path');
    const load = createRequire(join(electronApp.getAppPath(), 'dist', 'main', 'main.js'));
    const pty = load('node-pty');
    const [file, args] = windows
      ? ['cmd.exe', ['/d', '/c', 'echo pty-answer']]
      : ['/bin/sh', ['-c', 'echo pty-answer']];
    return new Promise((resolve) => {
      let text = '';
      const shell = pty.spawn(file, args, { cols: 80, rows: 24, cwd: process.cwd() });
      shell.onData((data) => {
        text += data;
      });
      shell.onExit(({ exitCode }) => {
        resolve({ exitCode, text });
      });
    });
  }, process.platform === 'win32');
  if (answer.exitCode !== 0 || !answer.text.includes('pty-answer')) {
    throw new Error(`The shell did not answer: ${JSON.stringify(answer)}`);
  }
  console.log('package-check: a shell answers through node-pty');
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}
