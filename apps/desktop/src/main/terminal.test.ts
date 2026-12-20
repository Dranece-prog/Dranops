import { describe, expect, it } from 'vitest';

import {
  launcherScript,
  linuxTerminalPlan,
  macLauncherScript,
  openInTerminal,
  terminalPlan,
} from './terminal.js';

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

  it('writes a shell script for Terminal.app on macOS, each word quoted for sh', () => {
    const script = macLauncherScript({
      node: '/opt/homebrew/bin/node',
      cli: "/Applications/Dranops.app/Contents/Resources/it's/bin.mjs",
      args: ['resume', 'abcd1234'],
      dataDir: '/Users/zo\u00e9/data',
    });
    expect(script).toBe(
      [
        '#!/bin/sh',
        "export DRANOPS_DATA_DIR='/Users/zo\u00e9/data'",
        "exec '/opt/homebrew/bin/node' '/Applications/Dranops.app/Contents/Resources/it'\\''s/bin.mjs' 'resume' 'abcd1234'",
        '',
      ].join('\n'),
    );
  });

  it("runs the script in the system's chosen terminal on Linux, else the first one installed", () => {
    const found = (names: string[]) => (name: string) =>
      names.includes(name) ? `/usr/bin/${name}` : undefined;
    expect(linuxTerminalPlan('/d/run.sh', found(['x-terminal-emulator', 'xterm']))).toEqual({
      program: '/usr/bin/x-terminal-emulator',
      args: ['-e', '/d/run.sh'],
    });
    expect(linuxTerminalPlan('/d/run.sh', found(['gnome-terminal', 'xterm']))).toEqual({
      program: '/usr/bin/gnome-terminal',
      args: ['--', '/d/run.sh'],
    });
    expect(linuxTerminalPlan('/d/run.sh', found(['xfce4-terminal']))).toEqual({
      program: '/usr/bin/xfce4-terminal',
      args: ['-x', '/d/run.sh'],
    });
    expect(linuxTerminalPlan('/d/run.sh', found(['kitty']))).toEqual({
      program: '/usr/bin/kitty',
      args: ['/d/run.sh'],
    });
    expect(linuxTerminalPlan('/d/run.sh', found([]))).toBeUndefined();
  });

  it('says in the interface language that no terminal could be opened elsewhere', async () => {
    const access = { cli: '/app/bin.mjs', dataDir: '/data', dataDirFromEnv: false };
    expect(
      await openInTerminal(access, 'resume-abcd1234', ['resume', 'abcd1234'], 'freebsd'),
    ).toEqual({
      ok: false,
      error: { key: 'error.windows-only' },
    });
  });
});
