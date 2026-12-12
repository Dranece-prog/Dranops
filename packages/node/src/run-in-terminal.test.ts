import os from 'node:os';

import { describe, expect, it } from 'vitest';

import { runInTerminal } from './run-in-terminal.js';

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
