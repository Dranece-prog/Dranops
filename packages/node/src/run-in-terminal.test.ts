import os from 'node:os';

import { describe, expect, it } from 'vitest';

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';

import { HOST, wsl } from '@dranops/core';

import { runInTerminal, shellCommand } from './run-in-terminal.js';

describe('runInTerminal', () => {
  const where = { cwd: os.tmpdir(), env: { ...process.env, DRANOPS_INSTANCE: 'i-1' } };

  it('passes arguments untouched and the environment, and returns the exit code', async () => {
    const script =
      'process.exit(process.argv[1] === "a b (c)" && process.env.DRANOPS_INSTANCE === "i-1" ? 3 : 4)';
    await expect(runInTerminal(process.execPath, ['-e', script, 'a b (c)'], where)).resolves.toBe(
      3,
    );
  });

  it('gives Ctrl+C handling back afterwards', async () => {
    const before = process.listenerCount('SIGINT');
    await runInTerminal(process.execPath, ['-e', '0'], where);
    expect(process.listenerCount('SIGINT')).toBe(before);
  });

  it('can run without the terminal: no input to wait for, no output to print', async () => {
    // With the terminal's input a non-interactive agent CLI waits for it before going on.
    const script = 'process.stdin.on("end", () => process.exit(7)); process.stdin.resume();';
    const started = Date.now();
    await expect(
      runInTerminal(process.execPath, ['-e', script], { ...where, detached: true }),
    ).resolves.toBe(7);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('fails when the program cannot start', async () => {
    await expect(runInTerminal('dranops-no-such-program', [], where)).rejects.toThrow();
  });
});

describe('shellCommand', () => {
  it('runs a user command in the shell of its side, in its folder', () => {
    expect(
      shellCommand(wsl('Ubuntu'), '/home/user/c 1', 'npm ci && ./prepare.sh', 'win32'),
    ).toEqual({
      program: 'wsl.exe',
      args: [
        '-d',
        'Ubuntu',
        '--cd',
        '/home/user/c 1',
        '--exec',
        'bash',
        '-lc',
        'npm ci && ./prepare.sh',
      ],
    });
    expect(shellCommand(HOST, 'C:\\c', './prepare.ps1', 'win32')).toEqual({
      program: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        './prepare.ps1\n$dranopsOk = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $dranopsOk) { exit 1 }',
      ],
      cwd: 'C:\\c',
    });
    expect(shellCommand(HOST, '/c', 'make prepare', 'linux')).toEqual({
      program: '/bin/sh',
      args: ['-c', 'make prepare'],
      cwd: '/c',
    });
  });

  it('gives a host command its folder, and its exit code back', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'dranops-prepare-'));
    try {
      const node = JSON.stringify(process.execPath);
      const run = shellCommand(
        HOST,
        folder,
        `${process.platform === 'win32' ? '& ' : ''}${node} -e "require('fs').writeFileSync('ran.txt', 'x'); process.exit(3)"`,
        process.platform,
      );
      await expect(
        runInTerminal(run.program, run.args, {
          cwd: run.cwd ?? folder,
          env: process.env,
          detached: true,
        }),
      ).resolves.toBe(3);
      expect(existsSync(path.join(folder, 'ran.txt'))).toBe(true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    // A real shell: PowerShell can take more than the default 5 s to start on a cold runner.
  }, 30_000);
});
