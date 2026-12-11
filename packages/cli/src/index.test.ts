import { describe, expect, it } from 'vitest';

import { VERSION, run } from './index.js';

function capture(): { out: string[]; err: string[]; io: Parameters<typeof run>[1] } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l) => out.push(l), err: (l) => err.push(l) } };
}

describe('run', () => {
  it('prints the status line when called without arguments', () => {
    const c = capture();
    expect(run([], c.io)).toBe(0);
    expect(c.out).toEqual([`dranops ${VERSION} (early)`]);
  });

  it('prints the version with --version', () => {
    const c = capture();
    expect(run(['--version'], c.io)).toBe(0);
    expect(c.out).toEqual([VERSION]);
  });

  it('rejects unknown arguments with exit code 2', () => {
    const c = capture();
    expect(run(['--nope'], c.io)).toBe(2);
    expect(c.err[0]).toBe('Unknown argument: --nope');
  });
});
