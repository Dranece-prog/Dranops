import { describe, expect, it } from 'vitest';

import { DEMO_CHECKS, parseSetupOutput, quotaProbeArgs } from './setup-view.js';

describe('parseSetupOutput', () => {
  it("reads the command line's checks", () => {
    const checks = [
      { area: 'github', subject: 'gh', state: 'missing', code: 'gh.missing', params: {} },
    ];
    expect(parseSetupOutput(JSON.stringify({ checks }))).toEqual({ ok: true, checks });
  });

  it('refuses what is not a list of checks', () => {
    for (const out of ['', 'not json', '{}', '{"checks":[{"area":"tools"}]}']) {
      expect(parseSetupOutput(out)).toEqual({ ok: false, error: { key: 'error.setup-output' } });
    }
  });

  it('gives the demo a check to fix', () => {
    expect(DEMO_CHECKS.some((c) => c.state === 'missing' && c.subject === 'gh')).toBe(true);
  });
});

describe('quotaProbeArgs', () => {
  it('sets a schedule, or none', () => {
    expect(quotaProbeArgs(60)).toEqual(['config', 'quota-probe', '60']);
    expect(quotaProbeArgs(undefined)).toEqual(['config', 'quota-probe', 'off']);
    expect(quotaProbeArgs(2.5)).toBeUndefined();
  });
});
