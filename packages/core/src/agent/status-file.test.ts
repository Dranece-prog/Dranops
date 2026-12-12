import { describe, expect, it } from 'vitest';

import {
  isFresh,
  parseStatusFile,
  quotaReadings,
  STATUS_FRESH_MS,
  type StatusFile,
} from './status-file.js';

const NOW = '2026-01-01T00:00:00.000Z';
const NOW_S = Date.parse(NOW) / 1000;
const ago = (seconds: number): string => new Date(Date.parse(NOW) - seconds * 1000).toISOString();

const full = {
  session: 's-1',
  ts: ago(30),
  instance: 'i-1',
  model: 'Opus 5.5',
  costUsd: 0.2067832,
  contextPercent: 12,
  fiveHour: { used: 0, resetsAt: NOW_S + 3 * 3600 },
  sevenDay: { used: 39, resetsAt: NOW_S + 2 * 86400 },
};

describe('parseStatusFile', () => {
  it('reads what the status line script wrote', () => {
    expect(parseStatusFile(JSON.stringify(full))).toEqual(full);
  });

  it('needs only a session and a time', () => {
    expect(parseStatusFile('{"session":"s-1","ts":"2026-01-01T00:00:00.000Z"}')).toEqual({
      session: 's-1',
      ts: '2026-01-01T00:00:00.000Z',
    });
  });

  it.each([
    ['empty', ''],
    ['half written', '{"session":"s-1","ts":"2026-01-01T00:0'],
    ['not an object', '[1,2]'],
    ['no session', '{"ts":"2026-01-01T00:00:00.000Z"}'],
    ['no time', '{"session":"s-1"}'],
    ['a time that is not one', '{"session":"s-1","ts":"yesterday"}'],
  ])('gives nothing for a file that is %s', (_name, text) => {
    expect(parseStatusFile(text)).toBeUndefined();
  });

  it('ignores a context of 0%: the status line says so right after a compaction', () => {
    // Seen on a real session: 0 until the next answer, while /context said 7%.
    expect(parseStatusFile(JSON.stringify({ ...full, contextPercent: 0 }))?.contextPercent).toBe(
      undefined,
    );
    expect(parseStatusFile(JSON.stringify({ ...full, contextPercent: 1 }))?.contextPercent).toBe(1);
  });

  it('drops a figure of the wrong kind or out of range and keeps the rest', () => {
    const odd = {
      ...full,
      costUsd: '0.2',
      contextPercent: 140,
      model: 7,
      fiveHour: { used: 'a lot' },
      sevenDay: { used: 39, resetsAt: 'soon' },
    };
    expect(parseStatusFile(JSON.stringify(odd))).toEqual({
      session: 's-1',
      ts: full.ts,
      instance: 'i-1',
      sevenDay: { used: 39 },
    });
    expect(parseStatusFile(JSON.stringify({ ...full, costUsd: -1 }))?.costUsd).toBeUndefined();
  });
});

describe('isFresh', () => {
  const file = (seconds: number): StatusFile => ({ session: 's', ts: ago(seconds) });

  it('holds for a reading younger than ten minutes', () => {
    expect(STATUS_FRESH_MS).toBe(10 * 60 * 1000);
    expect(isFresh(file(599), NOW)).toBe(true);
    expect(isFresh(file(601), NOW)).toBe(false);
  });

  it('holds for a clock slightly ahead of ours', () => {
    expect(isFresh(file(-5), NOW)).toBe(true);
  });
});

describe('quotaReadings', () => {
  const file = (session: string, seconds: number, extra: Partial<StatusFile> = {}): StatusFile => ({
    session,
    ts: ago(seconds),
    ...extra,
  });

  it('is empty without any reading', () => {
    expect(quotaReadings([], NOW)).toEqual([]);
    expect(quotaReadings([file('a', 10, { costUsd: 1 })], NOW)).toEqual([]);
  });

  it('takes each window from the newest session that reported it', () => {
    const old = file('old', 3600, {
      fiveHour: { used: 80, resetsAt: NOW_S + 600 },
      sevenDay: { used: 30, resetsAt: NOW_S + 86400 },
    });
    const recent = file('new', 60, { fiveHour: { used: 5, resetsAt: NOW_S + 7200 } });
    expect(quotaReadings([old, recent], NOW)).toEqual([
      {
        window: 'five-hour',
        used: 5,
        resetsAt: new Date((NOW_S + 7200) * 1000).toISOString(),
        expired: false,
        at: recent.ts,
        session: 'new',
      },
      {
        window: 'seven-day',
        used: 30,
        resetsAt: new Date((NOW_S + 86400) * 1000).toISOString(),
        expired: false,
        at: old.ts,
        session: 'old',
      },
    ]);
  });

  it('knows a window has reset since the reading: its usage is no longer known', () => {
    const [reading] = quotaReadings(
      [file('a', 7200, { fiveHour: { used: 80, resetsAt: NOW_S - 600 } })],
      NOW,
    );
    expect(reading).toMatchObject({ window: 'five-hour', expired: true });
    expect(reading?.used).toBeUndefined();
  });

  it('keeps a reading without a reset time, never expired', () => {
    const [reading] = quotaReadings([file('a', 60, { sevenDay: { used: 10 } })], NOW);
    expect(reading).toMatchObject({ window: 'seven-day', used: 10, expired: false });
    expect(reading?.resetsAt).toBeUndefined();
  });
});
