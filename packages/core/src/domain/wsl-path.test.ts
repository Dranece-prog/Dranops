import { describe, expect, it } from 'vitest';

import { HOST, sameEnvironment, wsl } from './environment.js';
import { locate, parseWslUnc, toMntPath, toWslUnc } from './wsl-path.js';

describe('WSL path translation', () => {
  it.each([
    ['\\\\wsl.localhost\\Ubuntu\\home\\user\\app', 'Ubuntu', '/home/user/app'],
    ['\\\\wsl$\\Ubuntu\\home\\user\\app', 'Ubuntu', '/home/user/app'],
    ['//wsl.localhost/Ubuntu/home/user/app/', 'Ubuntu', '/home/user/app'],
    ['\\\\WSL.LOCALHOST\\Ubuntu-22.04\\home\\user', 'Ubuntu-22.04', '/home/user'],
    ['\\\\wsl.localhost\\Ubuntu\\home\\user\\my project', 'Ubuntu', '/home/user/my project'],
    ['\\\\wsl.localhost\\Ubuntu\\home\\User\\App', 'Ubuntu', '/home/User/App'],
    ['\\\\wsl.localhost\\Ubuntu', 'Ubuntu', '/'],
    ['\\\\wsl.localhost\\Ubuntu\\', 'Ubuntu', '/'],
  ])('%s → %s %s', (unc, distro, linuxPath) => {
    expect(parseWslUnc(unc)).toEqual({ distro, linuxPath });
  });

  it.each([
    'C:\\work\\app',
    '\\\\server\\share\\app',
    '/home/user/app',
    '\\\\wsl.localhost\\',
    '\\\\wsl.localhost\\my distro\\home',
  ])('%s is not a WSL path', (p) => {
    expect(parseWslUnc(p)).toBeUndefined();
  });

  it.each([
    ['Ubuntu', '/home/user/app', '\\\\wsl.localhost\\Ubuntu\\home\\user\\app'],
    ['Ubuntu', '/home/user/my project/', '\\\\wsl.localhost\\Ubuntu\\home\\user\\my project'],
    ['Ubuntu', '/', '\\\\wsl.localhost\\Ubuntu'],
  ])('%s %s → %s', (distro, linuxPath, unc) => {
    expect(toWslUnc({ distro, linuxPath })).toBe(unc);
  });

  it('goes back and forth without loss', () => {
    const p = { distro: 'Ubuntu-22.04', linuxPath: '/home/user/Projet A/src' };
    expect(parseWslUnc(toWslUnc(p))).toEqual(p);
  });
});

describe('sameEnvironment', () => {
  it('ignores the letter case of distribution names', () => {
    expect(sameEnvironment(wsl('Ubuntu'), wsl('ubuntu'))).toBe(true);
    expect(sameEnvironment(wsl('Ubuntu'), HOST)).toBe(false);
  });
});

describe('locate', () => {
  it('places a UNC path recorded on the host in its distribution', () => {
    expect(locate(HOST, '\\\\wsl$\\Ubuntu\\home\\user')).toEqual({
      environment: wsl('Ubuntu'),
      path: '/home/user',
    });
  });

  it('keeps host and WSL paths where they are', () => {
    expect(locate(HOST, 'C:\\work')).toEqual({ environment: HOST, path: 'C:\\work' });
    expect(locate(wsl('Ubuntu'), '/home/user')).toEqual({
      environment: wsl('Ubuntu'),
      path: '/home/user',
    });
  });
});

describe('toMntPath', () => {
  it.each([
    ['C:\\Users\\me\\My Data\\.dranops', '/mnt/c/Users/me/My Data/.dranops'],
    ['d:/work/', '/mnt/d/work'],
    ['E:\\', '/mnt/e'],
    ['\\\\server\\share\\x', undefined],
    ['/home/user', undefined],
  ])('%s → %s', (input, expected) => {
    expect(toMntPath(input)).toBe(expected);
  });
});
