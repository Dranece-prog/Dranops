import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { HOST, wsl } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import {
  captureShell,
  cwdFromOutput,
  launchArgs,
  serviceProgram,
  shellProgram,
  sshProgram,
  ZSH_STARTUP_FILES,
} from './shells.js';

describe('shellProgram', () => {
  it('runs PowerShell on Windows, the newer one when installed, reporting its folder', () => {
    const newer = shellProgram(HOST, 'C:\\work', { platform: 'win32', pwsh: 'C:\\pwsh\\pwsh.exe' });
    expect(newer.file).toBe('C:\\pwsh\\pwsh.exe');
    expect(newer.args.slice(0, 3)).toEqual(['-NoLogo', '-NoExit', '-Command']);
    expect(newer.args[3]).toContain(']9;9;');
    expect(newer.cwd).toBe('C:\\work');
    expect(shellProgram(HOST, 'C:\\work', { platform: 'win32' }).file).toBe('powershell.exe');
  });

  it("runs the user's shell elsewhere, reporting its folder", () => {
    const program = shellProgram(HOST, '/work', { platform: 'linux', shell: '/bin/zsh' });
    expect(program).toMatchObject({ file: '/bin/zsh', args: [], cwd: '/work' });
    expect(program.env?.PROMPT_COMMAND).toContain(']7;file://');
    expect(shellProgram(HOST, '/work', { platform: 'darwin' }).file).toBe('/bin/bash');
  });

  it("gives zsh startup files of Dranops' own that read the user's, and keep the user's folder for them", () => {
    const program = shellProgram(HOST, '/work', {
      platform: 'darwin',
      shell: '/bin/zsh',
      zdotdir: '/data/zsh',
      userZdotdir: '/Users/user/.config/zsh',
    });
    expect(program).toMatchObject({ file: '/bin/zsh', args: [], cwd: '/work' });
    expect(program.env).toEqual({
      ZDOTDIR: '/data/zsh',
      DRANOPS_USER_ZDOTDIR: '/Users/user/.config/zsh',
    });
    // Without a folder for those files, the variable bash reads.
    expect(shellProgram(HOST, '/work', { platform: 'darwin', shell: '/bin/zsh' }).env).toEqual({
      PROMPT_COMMAND: expect.stringContaining(']7;file://') as unknown,
    });
    expect(Object.keys(ZSH_STARTUP_FILES).sort()).toEqual(['.zshenv', '.zshrc']);
  });

  it('opens a WSL shell in its distribution and folder, with bash reporting its folder', () => {
    const program = shellProgram(wsl('Ubuntu-22.04'), '/home/user/api', {
      platform: 'win32',
      home: 'C:\\Users\\user',
    });
    expect(program.file).toBe('wsl.exe');
    expect(program.args.slice(0, 7)).toEqual([
      '-d',
      'Ubuntu-22.04',
      '--cd',
      '/home/user/api',
      '--exec',
      'bash',
      '-c',
    ]);
    expect(program.args[7]).toContain('--rcfile');
    expect(program.args[7]).toContain(']7;file://');
    // wsl.exe runs from a Windows folder; the shell then goes to --cd.
    expect(program.cwd).toBe('C:\\Users\\user');
  });
});

describe('sshProgram', () => {
  it("runs the user's OpenSSH on Windows, with the server as its one argument", () => {
    expect(sshProgram(HOST, 'deploy@app-1', { platform: 'win32', home: 'C:\\Users\\u' })).toEqual({
      file: 'ssh.exe',
      args: ['deploy@app-1'],
      cwd: 'C:\\Users\\u',
    });
    expect(sshProgram(HOST, 'app-1', { platform: 'linux', home: '/home/u' })).toEqual({
      file: 'ssh',
      args: ['app-1'],
      cwd: '/home/u',
    });
  });

  it("runs the distribution's ssh, with its keys and configuration, from its home", () => {
    expect(sshProgram(wsl('Ubuntu'), 'app-1', { platform: 'win32', home: 'C:\\Users\\u' })).toEqual(
      {
        file: 'wsl.exe',
        args: ['-d', 'Ubuntu', '--cd', '~', '--exec', 'ssh', 'app-1'],
        cwd: 'C:\\Users\\u',
      },
    );
  });
});

describe('cwdFromOutput', () => {
  it('reads the last folder a shell reported, in either form', () => {
    expect(cwdFromOutput('PS> \x1b]9;9;C:\\work\\api\x1b\\PS C:\\work\\api> ')).toBe(
      'C:\\work\\api',
    );
    expect(cwdFromOutput('\x1b]7;file://box/home/user/my%20api\x07$ ')).toBe('/home/user/my api');
    expect(cwdFromOutput('\x1b]9;9;C:\\a\x07 \x1b]9;9;C:\\b\x07')).toBe('C:\\b');
    expect(cwdFromOutput('no folder here')).toBeUndefined();
  });
});

describe('launchArgs', () => {
  const cli = 'C:\\app\\cli\\bin.mjs';

  it('starts an instance with the id the app chose and only what the user gave', () => {
    expect(launchArgs(cli, { kind: 'start', id: 'abc', ticket: 'API-1' })).toEqual([
      cli,
      'start',
      '--id',
      'abc',
      '--ticket',
      'API-1',
    ]);
    expect(
      launchArgs(cli, { kind: 'start', id: 'abc', project: 'API', prompt: 'Fix the "login" page' }),
    ).toEqual([
      cli,
      'start',
      '--id',
      'abc',
      '--project',
      'API',
      '--prompt',
      'Fix the "login" page',
    ]);
  });

  it('passes every other choice of the card', () => {
    expect(
      launchArgs(cli, {
        kind: 'start',
        id: 'abc',
        project: 'API',
        scope: 'review',
        noBranch: true,
      }),
    ).toEqual([
      cli,
      'start',
      '--id',
      'abc',
      '--project',
      'API',
      '--no-branch',
      '--scope',
      'review',
    ]);
  });

  it('starts a free session with neither a project nor a ticket', () => {
    expect(launchArgs(cli, { kind: 'start', id: 'abc' })).toEqual([
      cli,
      'start',
      '--id',
      'abc',
      '--free',
    ]);
  });

  it('resumes an instance by its id', () => {
    expect(launchArgs(cli, { kind: 'resume', id: 'abc' })).toEqual([cli, 'resume', 'abc']);
  });

  it("runs an instance's workflow from where it is", () => {
    expect(launchArgs(cli, { kind: 'step', id: 'abc' })).toEqual([cli, 'step', 'abc']);
  });
});

describe('serviceProgram', () => {
  const env = { API_TOKEN: 'fabricated-token', MODE: 'dev' };

  it('runs the command with PowerShell on Windows, its variables in the environment', () => {
    const program = serviceProgram(
      {
        command: 'ssh -N -L 5433:db:5432 bastion',
        place: { environment: HOST, cwd: 'C:\\work' },
        env,
      },
      { platform: 'win32', pwsh: 'C:\\pwsh\\pwsh.exe' },
    );
    expect(program).toEqual({
      file: 'C:\\pwsh\\pwsh.exe',
      args: ['-NoLogo', '-Command', 'ssh -N -L 5433:db:5432 bastion'],
      cwd: 'C:\\work',
      env,
    });
  });

  it("runs the command with the user's shell elsewhere", () => {
    expect(
      serviceProgram(
        { command: 'npm run dev', place: { environment: HOST, cwd: '/work' }, env: {} },
        { platform: 'linux', shell: '/bin/zsh' },
      ),
    ).toEqual({ file: '/bin/zsh', args: ['-lc', 'npm run dev'], cwd: '/work', env: {} });
  });

  it('runs a WSL service in its distribution, its variables passed through WSLENV', () => {
    const program = serviceProgram(
      {
        command: 'npm run dev',
        place: { environment: wsl('Ubuntu-22.04'), cwd: '/home/user/web' },
        env,
      },
      { platform: 'win32', home: 'C:\\Users\\user', wslenv: 'USERPROFILE/p' },
    );
    expect(program).toEqual({
      file: 'wsl.exe',
      args: [
        '-d',
        'Ubuntu-22.04',
        '--cd',
        '/home/user/web',
        '--exec',
        'bash',
        '-lc',
        'npm run dev',
      ],
      cwd: 'C:\\Users\\user',
      env: { ...env, WSLENV: 'USERPROFILE/p:API_TOKEN:MODE' },
    });
    // The values stay in the environment: none is on the command line.
    expect(program.args.join(' ')).not.toContain('fabricated-token');
  });
});

describe('captureShell', () => {
  it('names the shell a local terminal runs: bash in a distribution, PowerShell on Windows', () => {
    expect(captureShell('wsl:Ubuntu', 'win32')).toBe('posix');
    expect(captureShell('host', 'win32')).toBe('powershell');
    expect(captureShell('host', 'linux')).toBe('posix');
    expect(captureShell('host', 'darwin')).toBe('posix');
  });
});

describe.runIf(existsSync('/bin/zsh'))('the zsh startup files with a real zsh', () => {
  it("read the user's .zshrc, then report the folder before each prompt", () => {
    const base = mkdtempSync(path.join(os.tmpdir(), 'dranops-zsh-'));
    try {
      const ours = path.join(base, 'ours');
      const home = path.join(base, 'home');
      execFileSync('mkdir', ['-p', ours, home]);
      for (const [name, text] of Object.entries(ZSH_STARTUP_FILES)) {
        writeFileSync(path.join(ours, name), text);
      }
      writeFileSync(path.join(home, '.zshrc'), 'USER_RC=read\n');
      const out = execFileSync(
        '/bin/zsh',
        ['-i', '-c', 'print -r -- "$USER_RC ${precmd_functions[*]} $ZDOTDIR"'],
        { env: { PATH: '/usr/bin:/bin', HOME: home, ZDOTDIR: ours }, encoding: 'utf8' },
      );
      expect(out.trim()).toBe(`read __dranops_cwd ${home}`);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
