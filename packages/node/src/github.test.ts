import { describe, expect, it } from 'vitest';

import { fail, ok } from '@dranops/core';

import type { Runner } from './git.js';
import { findHostGh, hostGhSide, knownGhPlaces, runGh, wslGhSide, type GhSide } from './github.js';

const windows = (files: string[], pathVariable = '') => ({
  platform: 'win32' as const,
  pathVariable,
  isFile: (file: string) => Promise.resolve(files.includes(file)),
});

describe('findHostGh', () => {
  it('takes gh from the PATH first', async () => {
    const lookup = windows(['C:\\tools\\gh.exe'], 'C:\\other;C:\\tools');
    await expect(findHostGh(lookup, {})).resolves.toBe('C:\\tools\\gh.exe');
  });

  it('else looks where its installers put it, the PATH of the desktop being shorter', async () => {
    const env = {
      ProgramFiles: 'C:\\Program Files',
      LOCALAPPDATA: 'C:\\Users\\user\\AppData\\Local',
    };
    expect(knownGhPlaces('win32', env)).toEqual([
      'C:\\Program Files\\GitHub CLI\\gh.exe',
      'C:\\Users\\user\\AppData\\Local\\Programs\\GitHub CLI\\gh.exe',
    ]);
    const userScope = 'C:\\Users\\user\\AppData\\Local\\Programs\\GitHub CLI\\gh.exe';
    await expect(findHostGh(windows([userScope]), env)).resolves.toBe(userScope);
    await expect(findHostGh(windows([]), env)).resolves.toBeUndefined();
  });

  it('knows Homebrew on macOS', () => {
    expect(knownGhPlaces('darwin', {})).toEqual(['/opt/homebrew/bin/gh', '/usr/local/bin/gh']);
  });
});

describe('gh sides', () => {
  it('runs gh on this machine with prompts and colours off, and reports why it failed', async () => {
    const seen: { program: string; args: readonly string[]; env?: unknown }[] = [];
    const run: Runner = (program, args, options) => {
      seen.push({ program, args, env: options?.env });
      options?.onError?.('\nHTTP 401: Bad credentials (https://api.github.com/graphql)\n');
      return Promise.resolve(undefined);
    };
    const side = hostGhSide(run, () => Promise.resolve('C:\\gh.exe'));
    const result = await side.run(['issue', 'list']);
    expect(result).toEqual(
      fail(`${side.name}: HTTP 401: Bad credentials (https://api.github.com/graphql)`),
    );
    expect(seen[0]).toMatchObject({ program: 'C:\\gh.exe', args: ['issue', 'list'] });
    expect(seen[0]?.env).toMatchObject({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1' });
  });

  it('says gh was not found rather than running nothing', async () => {
    const side = hostGhSide(
      () => Promise.resolve(''),
      () => Promise.resolve(undefined),
    );
    expect(await side.run(['issue', 'list'])).toEqual(fail(`${side.name}: gh was not found`));
  });

  it('runs gh inside a distribution through wsl.exe', async () => {
    const seen: string[] = [];
    const run: Runner = (program, args) => {
      seen.push([program, ...args].join(' '));
      return Promise.resolve('[]');
    };
    expect(await wslGhSide('Ubuntu', run).run(['pr', 'list'])).toEqual(ok('[]'));
    expect(seen).toEqual(['wsl.exe -d Ubuntu -e gh pr list']);
  });
});

describe('runGh', () => {
  const side = (name: string, answer: string | undefined): GhSide => ({
    name,
    run: () => Promise.resolve(answer === undefined ? fail(`${name}: not logged in`) : ok(answer)),
  });

  it('uses the first side that works', async () => {
    expect(await runGh([side('Windows', undefined), side('Ubuntu', '[]')], ['x'])).toEqual(
      ok({ out: '[]', side: 'Ubuntu' }),
    );
  });

  it('gives every reason when no side works', async () => {
    expect(await runGh([side('Windows', undefined), side('Ubuntu', undefined)], ['x'])).toEqual(
      fail('gh failed. Windows: not logged in; Ubuntu: not logged in'),
    );
  });
});
