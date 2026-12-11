import { describe, expect, it } from 'vitest';

import { VERSION, run } from './index.js';
import { testContext } from './testing.js';

describe('run', () => {
  it('prints the status line without arguments', async () => {
    const ctx = testContext();
    expect(await run([], ctx)).toBe(0);
    expect(ctx.lines).toEqual([`dranops ${VERSION} (early)`]);
  });

  it('prints the version', async () => {
    const ctx = testContext();
    expect(await run(['--version'], ctx)).toBe(0);
    expect(ctx.lines).toEqual([VERSION]);
  });

  it('rejects an unknown command with exit code 2 and the usage', async () => {
    const ctx = testContext();
    expect(await run(['--nope'], ctx)).toBe(2);
    expect(ctx.errors[0]).toBe('Unknown argument: --nope');
    expect(ctx.errors[1]).toContain('Usage: dranops');
  });

  it('rejects an unknown option with exit code 2', async () => {
    const ctx = testContext();
    expect(await run(['project', 'list', '--bogus'], ctx)).toBe(2);
    expect(ctx.errors[0]).toContain('--bogus');
  });
});
