import { describe, expect, it } from 'vitest';

import { findAgentExecutable, type ExecutableLookup } from './executable.js';

const BINARY = ['node_modules', 'pkg', 'bin', 'agent.exe'];

function lookup(
  platform: NodeJS.Platform,
  pathVariable: string,
  files: string[],
): ExecutableLookup {
  return { platform, pathVariable, isFile: (f) => Promise.resolve(files.includes(f)) };
}

describe('findAgentExecutable', () => {
  it('finds a .exe on a Windows PATH, first folder first', async () => {
    const files = ['C:\\two\\agent.exe', 'C:\\one\\agent.exe'];
    await expect(
      findAgentExecutable('agent', BINARY, lookup('win32', 'C:\\one;C:\\two', files)),
    ).resolves.toBe('C:\\one\\agent.exe');
  });

  it('goes through an npm .cmd shim to the binary of the package', async () => {
    const files = ['C:\\npm\\agent.cmd', 'C:\\npm\\node_modules\\pkg\\bin\\agent.exe'];
    await expect(
      findAgentExecutable('agent', BINARY, lookup('win32', 'C:\\npm', files)),
    ).resolves.toBe('C:\\npm\\node_modules\\pkg\\bin\\agent.exe');
  });

  it('never returns a .cmd shim itself', async () => {
    await expect(
      findAgentExecutable('agent', BINARY, lookup('win32', 'C:\\npm', ['C:\\npm\\agent.cmd'])),
    ).resolves.toBeUndefined();
  });

  it('finds a file by its plain name elsewhere', async () => {
    await expect(
      findAgentExecutable('agent', BINARY, lookup('linux', '/a:/usr/bin', ['/usr/bin/agent'])),
    ).resolves.toBe('/usr/bin/agent');
  });
});
