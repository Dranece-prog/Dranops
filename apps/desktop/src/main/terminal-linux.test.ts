// On Linux with a display (the CI's runner under Xvfb, with xterm installed): a
// session opened in a terminal of the system really runs.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { openInTerminal } from './terminal.js';

describe.runIf(process.platform === 'linux' && process.env.DRANOPS_LINUX_GUI_TEST === '1')(
  'a terminal of this Linux desktop',
  () => {
    it('runs the command line in a new window', async () => {
      const base = mkdtempSync(path.join(os.tmpdir(), 'dranops-terminal-'));
      const marker = path.join(base, 'ran');
      // A stand-in for the command line: it says where it runs, then ends.
      const cli = path.join(base, 'cli.mjs');
      writeFileSync(
        cli,
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' '));\n`,
      );
      try {
        const opened = await openInTerminal(
          { cli, dataDir: base, dataDirFromEnv: true },
          'resume-abcd1234',
          ['resume', 'abcd1234'],
          'linux',
        );
        expect(opened).toEqual({ ok: true });
        const deadline = Date.now() + 30_000;
        let text = '';
        while (text === '' && Date.now() < deadline) {
          try {
            text = readFileSync(marker, 'utf8');
          } catch {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }
        expect(text).toBe('resume abcd1234');
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    }, 60_000);
  },
);
