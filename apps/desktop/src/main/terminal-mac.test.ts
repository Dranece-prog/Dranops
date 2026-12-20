// On a Mac with a desktop session (the CI's macOS runner): a session opened in
// Terminal.app really runs, and its window can be brought to the front.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { bringMacWindowToFront } from '@dranops/node';
import { describe, expect, it } from 'vitest';

import { openInTerminal } from './terminal.js';

describe.runIf(process.platform === 'darwin' && process.env.DRANOPS_MAC_GUI_TEST === '1')(
  'Terminal.app on this Mac',
  () => {
    it('runs the command line in a new window, which comes to the front on request', async () => {
      const base = mkdtempSync(path.join(os.tmpdir(), 'dranops-terminal-'));
      const marker = path.join(base, 'ran');
      // A stand-in for the command line: it says where it runs, then waits.
      const cli = path.join(base, 'cli.mjs');
      writeFileSync(
        cli,
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, String(process.pid) + ' ' + process.argv.slice(2).join(' '));\nsetTimeout(() => undefined, 60_000);\n`,
      );
      let pid: number | undefined;
      try {
        const opened = await openInTerminal(
          { cli, dataDir: base, dataDirFromEnv: true },
          'resume-abcd1234',
          ['resume', 'abcd1234'],
          'darwin',
        );
        expect(opened).toEqual({ ok: true });
        const deadline = Date.now() + 30_000;
        let text = '';
        while (Date.now() < deadline) {
          text = (() => {
            try {
              return readFileSync(marker, 'utf8');
            } catch {
              return '';
            }
          })();
          if (text !== '') break;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        const [first, ...args] = text.split(' ');
        pid = Number(first);
        expect(args).toEqual(['resume', 'abcd1234']);
        expect(await bringMacWindowToFront(pid)).toBe('front');
      } finally {
        if (pid !== undefined && Number.isInteger(pid)) process.kill(pid);
        rmSync(base, { recursive: true, force: true });
      }
    }, 60_000);
  },
);
