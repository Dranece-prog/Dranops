import { describe, expect, it } from 'vitest';

import { launcherScript, terminalPlan } from './terminal.js';

describe('terminal', () => {
  it('opens a tab of Windows Terminal when installed, else a console window', () => {
    expect(terminalPlan('C:\\d\\run.cmd', 'C:\\apps\\wt.exe')).toEqual({
      program: 'C:\\apps\\wt.exe',
      commandLine: '-w 0 new-tab --title Dranops cmd.exe /k "C:\\d\\run.cmd"',
    });
    expect(terminalPlan('C:\\d\\run.cmd', undefined)).toEqual({
      program: 'cmd.exe',
      commandLine: '/d /c start "Dranops" cmd.exe /k "C:\\d\\run.cmd"',
    });
  });

  it('writes the command, and the data folder only when the user chose one', () => {
    const base = {
      node: 'C:\\node\\node.exe',
      cli: 'C:\\My App\\cli\\bin.mjs',
      args: ['resume', 'abcd1234'],
    };
    expect(launcherScript(base)).toBe(
      '@echo off\r\n"C:\\node\\node.exe" "C:\\My App\\cli\\bin.mjs" "resume" "abcd1234"\r\n',
    );
    expect(launcherScript({ ...base, dataDir: 'D:\\data' })).toContain(
      'set "DRANOPS_DATA_DIR=D:\\data"\r\n',
    );
  });
});
