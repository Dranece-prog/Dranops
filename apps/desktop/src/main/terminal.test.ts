import { describe, expect, it } from 'vitest';

import { launcherScript, openInTerminal, terminalPlan } from './terminal.js';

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
      '@echo off\r\nchcp 65001 >nul\r\n"C:\\node\\node.exe" "C:\\My App\\cli\\bin.mjs" "resume" "abcd1234"\r\n',
    );
    expect(launcherScript({ ...base, dataDir: 'D:\\data' })).toContain(
      'set "DRANOPS_DATA_DIR=D:\\data"\r\n',
    );
  });

  it('reads its own lines as UTF-8, so a path with an accent survives any console code page', () => {
    const script = launcherScript({
      node: 'C:\\node\\node.exe',
      cli: 'C:\\Users\\Zo\u00e9\\app\\bin.mjs',
      args: ['resume', 'abcd1234'],
      dataDir: 'C:\\Users\\Zo\u00e9\\data',
    });
    const lines = script.split('\r\n');
    // The code page is set before any line that holds a path.
    expect(lines.slice(0, 2)).toEqual(['@echo off', 'chcp 65001 >nul']);
    expect(lines.findIndex((line) => line.includes('Zo\u00e9'))).toBeGreaterThan(1);
  });

  it('says in the interface language that terminals open on Windows only', async () => {
    const access = { cli: '/app/bin.mjs', dataDir: '/data', dataDirFromEnv: false };
    expect(
      await openInTerminal(access, 'resume-abcd1234', ['resume', 'abcd1234'], 'linux'),
    ).toEqual({
      ok: false,
      error: { key: 'error.windows-only' },
    });
  });
});
