import { describe, expect, it } from 'vitest';

import { wslGit, type Runner } from './git.js';
import { parseDistroList, parseProcLines, runningDistros, wslHome, wslProcesses } from './wsl.js';

/** Records calls and answers from a function of the arguments. */
function recorder(answer: (args: readonly string[]) => string | undefined) {
  const calls: (readonly string[])[] = [];
  const run: Runner = (program, args) => {
    calls.push([program, ...args]);
    return Promise.resolve(answer(args));
  };
  return { run, calls };
}

describe('running distributions', () => {
  it('reads names from UTF-16 output with a BOM and CRLF', () => {
    expect(parseDistroList('﻿Ubuntu-22.04\r\nDebian\r\n\r\n')).toEqual(['Ubuntu-22.04', 'Debian']);
  });

  it('reads no distribution when wsl.exe fails or is missing', async () => {
    await expect(runningDistros(recorder(() => undefined).run)).resolves.toEqual([]);
  });

  it('asks for names only, never the localised table', async () => {
    const { run, calls } = recorder(() => 'Ubuntu\r\n');
    await runningDistros(run);
    expect(calls).toEqual([['wsl.exe', '--list', '--running', '--quiet']]);
  });
});

describe('wslHome', () => {
  it('accepts an absolute Linux path only', async () => {
    await expect(wslHome('Ubuntu', recorder(() => '/home/user').run)).resolves.toBe('/home/user');
    await expect(wslHome('Ubuntu', recorder(() => 'oops').run)).resolves.toBeUndefined();
  });
});

describe('wslProcesses', () => {
  const stat = (pid: number, start: number) => {
    const fields = Array.from({ length: 30 }, (_, i) => String(i + 3));
    fields[19] = String(start);
    return `${String(pid)} (claude) ${fields.join(' ')}`;
  };

  it('parses one line per existing pid', () => {
    expect(parseProcLines(`2201 ${stat(2201, 36623)}\n`)).toEqual(new Map([[2201, 36623n]]));
  });

  it('checks all pids in one call, start times included', async () => {
    const { run, calls } = recorder(() => `2201 ${stat(2201, 36623)}\n2776 ${stat(2776, 5)}\n`);
    const table = wslProcesses('Ubuntu', run);
    await expect(
      table.check([
        { pid: 2201, start: 36623n },
        { pid: 2776, start: 1n },
        { pid: 50045, start: 9n },
      ]),
    ).resolves.toEqual([true, false, false]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 5)).toEqual(['wsl.exe', '-d', 'Ubuntu', '-e', 'sh']);
    expect(calls[0]?.slice(-3)).toEqual(['2201', '2776', '50045']);
  });

  it('answers unknown when the distribution cannot be reached', async () => {
    const table = wslProcesses('Ubuntu', recorder(() => undefined).run);
    await expect(table.check([{ pid: 1 }])).resolves.toEqual(['unknown']);
  });
});

describe('wslGit', () => {
  it('runs git inside the distribution and keeps the Linux root as printed', async () => {
    const { run, calls } = recorder((args) =>
      args.includes('--show-toplevel') ? '/home/user/my app\n' : undefined,
    );
    await expect(wslGit('Ubuntu', run).root('/home/user/my app/src')).resolves.toBe(
      '/home/user/my app',
    );
    expect(calls[0]).toEqual([
      'wsl.exe',
      '-d',
      'Ubuntu',
      '-e',
      'git',
      '-C',
      '/home/user/my app/src',
      'rev-parse',
      '--show-toplevel',
    ]);
  });
});
