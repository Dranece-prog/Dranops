import { describe, expect, it } from 'vitest';

import type { Runner } from './git.js';
import {
  hostAgentProgram,
  hostAgentVersion,
  hostGitVersion,
  hostScratchFolder,
  wslAgentVersion,
  wslGitVersion,
  wslScratchFolder,
} from './tools.js';

function answering(answers: Record<string, string | undefined>): { run: Runner; asked: string[] } {
  const asked: string[] = [];
  const run: Runner = (program, args) => {
    const line = [program, ...args].join(' ');
    asked.push(line);
    return Promise.resolve(answers[line]);
  };
  return { run, asked };
}

describe('versions', () => {
  it('reads the agent CLI version from what it prints', async () => {
    const { run } = answering({ '/bin/claude --version': '2.1.345 (Claude Code)\n' });
    await expect(hostAgentVersion(run, '/bin/claude')).resolves.toEqual({
      path: '/bin/claude',
      version: '2.1.345',
    });
  });

  it('keeps the path when the version cannot be read', async () => {
    const { run } = answering({});
    await expect(hostAgentVersion(run, '/bin/claude')).resolves.toEqual({ path: '/bin/claude' });
  });

  it('asks the agent CLI of a distribution through wsl.exe, as sessions do', async () => {
    const { run, asked } = answering({
      'wsl.exe -d Ubuntu -e /home/u/bin/claude --version': '2.1.337 (Claude Code)\n',
    });
    await expect(wslAgentVersion('Ubuntu', '/home/u/bin/claude', run)).resolves.toEqual({
      path: '/home/u/bin/claude',
      version: '2.1.337',
    });
    expect(asked).toEqual(['wsl.exe -d Ubuntu -e /home/u/bin/claude --version']);
  });

  it('reads git on both sides', async () => {
    const { run } = answering({
      'git --version': 'git version 2.49.0.windows.1\n',
      'wsl.exe -d Ubuntu -e git --version': 'git version 2.34.1\n',
    });
    await expect(hostGitVersion(run)).resolves.toBe('2.49.0.windows.1');
    await expect(wslGitVersion('Ubuntu', run)).resolves.toBe('2.34.1');
    await expect(wslGitVersion('Debian', run)).resolves.toBeUndefined();
  });
});

describe('hostAgentProgram', () => {
  it('prefers DRANOPS_AGENT_PATH', async () => {
    await expect(hostAgentProgram({ DRANOPS_AGENT_PATH: '/x/claude' })).resolves.toBe('/x/claude');
  });
});

describe('throw-away folders', () => {
  it('is made and removed on this machine', async () => {
    const scratch = await hostScratchFolder();
    const { promises } = await import('node:fs');
    await expect(promises.stat(scratch.path)).resolves.toBeDefined();
    await scratch.remove();
    await expect(promises.stat(scratch.path)).rejects.toThrow();
  });

  it('is made inside the distribution, and only a folder it made is removed', async () => {
    const { run, asked } = answering({
      'wsl.exe -d Ubuntu -e mktemp -d /tmp/dranops-verify-XXXXXX': '/tmp/dranops-verify-a1B2c3\n',
    });
    const scratch = await wslScratchFolder('Ubuntu', run);
    expect(scratch?.path).toBe('/tmp/dranops-verify-a1B2c3');
    await scratch?.remove();
    expect(asked.at(-1)).toBe('wsl.exe -d Ubuntu -e rm -rf /tmp/dranops-verify-a1B2c3');
  });

  it('is undefined when the distribution answers something else', async () => {
    const { run } = answering({
      'wsl.exe -d Ubuntu -e mktemp -d /tmp/dranops-verify-XXXXXX': '/etc\n',
    });
    await expect(wslScratchFolder('Ubuntu', run)).resolves.toBeUndefined();
  });
});
