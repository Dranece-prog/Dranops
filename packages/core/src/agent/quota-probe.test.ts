import { describe, expect, it } from 'vitest';

import { probeStatus } from './quota-probe.js';

// Fabricated, in the shape the agent CLI prints with `--output-format stream-json`.
const line = (value: object) => JSON.stringify(value);
const EVENT = line({
  type: 'rate_limit_event',
  session_id: 'probe-1',
  rate_limit_info: {
    status: 'allowed',
    unifiedWindows: {
      five_hour: { utilization: 0.03, resetsAt: 1_800_000_000, status: 'allowed' },
      seven_day: { utilization: 0.615, resetsAt: 1_800_500_000, status: 'allowed' },
    },
  },
});

describe('probeStatus', () => {
  it("keeps both windows of the stream's rate limit event, as a status file", () => {
    const text = [
      line({ type: 'system', subtype: 'init', session_id: 'probe-1' }),
      'not json',
      EVENT,
      line({ type: 'result', subtype: 'success', session_id: 'probe-1' }),
    ].join('\n');
    expect(probeStatus(text, '2026-12-15T10:00:00.000Z')).toEqual({
      session: 'probe-1',
      ts: '2026-12-15T10:00:00.000Z',
      fiveHour: { used: 3, resetsAt: 1_800_000_000 },
      sevenDay: { used: 61.5, resetsAt: 1_800_500_000 },
    });
  });

  it('gives nothing when the stream holds no window', () => {
    expect(
      probeStatus(line({ type: 'result', session_id: 'p' }), '2026-12-15T10:00:00.000Z'),
    ).toBeUndefined();
    const empty = line({ type: 'rate_limit_event', session_id: 'p', rate_limit_info: {} });
    expect(probeStatus(empty, '2026-12-15T10:00:00.000Z')).toBeUndefined();
  });

  it('refuses a session id that could not name a file', () => {
    const odd = EVENT.replace('probe-1', '../x');
    expect(probeStatus(odd, '2026-12-15T10:00:00.000Z')?.session).toBe('probe');
  });
});
