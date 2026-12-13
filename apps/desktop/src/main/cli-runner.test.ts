import { describe, expect, it } from 'vitest';

import { refusal, runCli } from './cli-runner.js';

describe('refusal', () => {
  it("is the command line's last error line, else its last output line", () => {
    expect(refusal('Warning: x\nIts session is still running: close it first.\n', 'ok\n')).toBe(
      'Its session is still running: close it first.',
    );
    expect(refusal('', 'first\nlast\n\n')).toBe('last');
    expect(refusal('', '')).toBe('no message');
  });
});

describe('runCli', () => {
  it('says that Node.js is missing rather than failing', async () => {
    expect(await runCli({ node: undefined, cli: 'bin.mjs' }, ['sleep', 'x'])).toEqual({
      ok: false,
      error: { key: 'error.no-node' },
    });
  });

  it('runs the command line with the data folder, and reports a refusal', async () => {
    const script = [
      "if (process.argv[1] === 'ok') process.exit(0);",
      "process.stderr.write('refused in ' + process.env.DRANOPS_DATA_DIR + '\\n');",
      'process.exit(1);',
    ].join(' ');
    const access = { node: process.execPath, cli: '-e', dataDir: '/data' };
    // `-e <script>` stands in for the command line's file.
    expect(await runCli(access, [script, 'ok'])).toEqual({ ok: true });
    expect(await runCli(access, [script, 'no'])).toEqual({
      ok: false,
      error: { key: 'error.command', params: { reason: 'refused in /data' } },
    });
  });

  it('gives every line of a refusal that only --force would overcome', async () => {
    const script = [
      "process.stderr.write('Uncommitted changes would be lost:\\n/w/API/1\\n  ?? notes.txt\\nCommit or stash them in the worktree, or use --force to remove it anyway.\\n');",
      'process.exit(3);',
    ].join(' ');
    expect(await runCli({ node: process.execPath, cli: '-e' }, [script])).toEqual({
      ok: false,
      force: true,
      error: { key: 'error.uncommitted', params: { changes: '/w/API/1\n  ?? notes.txt' } },
    });
  });
});
