import { describe, expect, it } from 'vitest';

import { LOGIN_ENV_MARK, loginShellEnvironment, withLoginEnvironment } from './login-shell.js';

const output = (vars: Record<string, string>, before = ''): string =>
  `${before}${LOGIN_ENV_MARK}${Object.entries(vars)
    .map(([k, v]) => `${k}=${v}\0`)
    .join('')}`;

describe('withLoginEnvironment', () => {
  it("takes the login shell's PATH and locale, and leaves the rest", () => {
    const env = withLoginEnvironment(
      { PATH: '/usr/bin:/bin', HOME: '/Users/user' },
      { PATH: '/opt/homebrew/bin:/usr/bin:/bin', LANG: 'fr_FR.UTF-8', SECRET: 'x', HOME: '/x' },
    );
    expect(env).toEqual({
      PATH: '/opt/homebrew/bin:/usr/bin:/bin',
      LANG: 'fr_FR.UTF-8',
      HOME: '/Users/user',
    });
  });

  it('asks for UTF-8 when no locale is set anywhere, so accents reach the terminals', () => {
    expect(withLoginEnvironment({ PATH: '/bin' }, undefined)).toEqual({
      PATH: '/bin',
      LANG: 'en_US.UTF-8',
    });
    expect(withLoginEnvironment({ PATH: '/bin', LC_ALL: 'de_DE.UTF-8' }, {}).LANG).toBeUndefined();
    expect(withLoginEnvironment({ PATH: '/bin' }, { LC_CTYPE: 'UTF-8' })).toEqual({
      PATH: '/bin',
      LC_CTYPE: 'UTF-8',
    });
  });

  it('keeps its own PATH when the shell gave none', () => {
    expect(withLoginEnvironment({ PATH: '/bin', LANG: 'C.UTF-8' }, { HOME: '/x' })).toEqual({
      PATH: '/bin',
      LANG: 'C.UTF-8',
    });
  });
});

describe('loginShellEnvironment', () => {
  it("runs the user's shell as a login and interactive one, and reads what follows the mark", async () => {
    const calls: { program: string; args: readonly string[] }[] = [];
    const env = await loginShellEnvironment('/bin/zsh', (program, args) => {
      calls.push({ program, args });
      return Promise.resolve(
        output({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'fr_FR.UTF-8' }, 'Welcome!\n'),
      );
    });
    expect(calls[0]?.program).toBe('/bin/zsh');
    expect(calls[0]?.args.slice(0, 2)).toEqual(['-i', '-l']);
    expect(env).toEqual({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'fr_FR.UTF-8' });
  });

  it('gives nothing when the shell fails, takes too long, or prints no mark', async () => {
    expect(
      await loginShellEnvironment('/bin/zsh', () => Promise.resolve(undefined)),
    ).toBeUndefined();
    expect(
      await loginShellEnvironment('/bin/zsh', () => Promise.resolve('PATH=/bin\0')),
    ).toBeUndefined();
    expect(await loginShellEnvironment(undefined, () => Promise.resolve(''))).toBeUndefined();
  });
});

describe.skipIf(process.platform === 'win32')('loginShellEnvironment with a real shell', () => {
  it('reads the PATH of the shell this machine gives', async () => {
    const shell = process.env.SHELL ?? '/bin/sh';
    const env = await loginShellEnvironment(shell);
    expect(env?.PATH).toMatch(/\/bin/);
  });
});
