import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  readAllStatus,
  localDay,
  readCostLedgers,
  removeOldCostLedgers,
  readSessionEvents,
  readSessionStatus,
  removeOldSessionFiles,
  writeStatusFile,
} from './session-files.js';

let data: string;
beforeEach(() => {
  data = mkdtempSync(path.join(os.tmpdir(), 'dranops-files-'));
});
afterEach(() => {
  rmSync(data, { recursive: true, force: true });
});

describe('readSessionEvents', () => {
  it('reads the events of a session and none for an unknown one', async () => {
    mkdirSync(path.join(data, 'events'));
    writeFileSync(
      path.join(data, 'events', 'abc-1.jsonl'),
      '{"event":"Stop","ts":"2026-01-01T00:00:00.000Z"}\n{"half',
    );
    expect(await readSessionEvents(data, 'abc-1')).toEqual([
      { event: 'Stop', ts: '2026-01-01T00:00:00.000Z' },
    ]);
    expect(await readSessionEvents(data, 'other')).toEqual([]);
    expect(await readSessionEvents(data, '../events/abc-1')).toEqual([]);
  });
});

describe('removeOldSessionFiles', () => {
  it('removes event and status files older than the limit, keeps the rest', async () => {
    const now = Date.now();
    for (const folder of ['events', 'status']) {
      mkdirSync(path.join(data, folder));
      for (const [name, ageH] of [
        ['old', 25],
        ['new', 1],
      ] as const) {
        const file = path.join(data, folder, name);
        writeFileSync(file, '');
        const t = (now - ageH * 3600_000) / 1000;
        utimesSync(file, t, t);
      }
    }
    await removeOldSessionFiles(data, now, 24 * 3600_000);
    expect(readdirSync(path.join(data, 'events'))).toEqual(['new']);
    expect(readdirSync(path.join(data, 'status'))).toEqual(['new']);
  });

  it('does nothing when the folders do not exist', async () => {
    await expect(removeOldSessionFiles(data, Date.now(), 1)).resolves.toBeUndefined();
  });
});

describe('status files', () => {
  const file = (session: string, extra = '') =>
    `{"session":"${session}","ts":"2026-01-01T00:00:00.000Z"${extra}}`;

  it('reads the figures of a session, and none for a missing, half-written or unsafe one', async () => {
    mkdirSync(path.join(data, 'status'));
    writeFileSync(path.join(data, 'status', 'abc-1.json'), file('abc-1', ',"costUsd":0.5'));
    writeFileSync(path.join(data, 'status', 'half.json'), '{"session":"half","ts":"2026-01');
    expect(await readSessionStatus(data, 'abc-1')).toEqual({
      session: 'abc-1',
      ts: '2026-01-01T00:00:00.000Z',
      costUsd: 0.5,
    });
    expect(await readSessionStatus(data, 'half')).toBeUndefined();
    expect(await readSessionStatus(data, 'other')).toBeUndefined();
    expect(await readSessionStatus(data, '../status/abc-1')).toBeUndefined();
  });

  it('reads every session that left figures, skipping what is not one', async () => {
    expect(await readAllStatus(data)).toEqual([]);
    mkdirSync(path.join(data, 'status'));
    writeFileSync(path.join(data, 'status', 'a.json'), file('a'));
    writeFileSync(path.join(data, 'status', 'b.json'), file('b'));
    writeFileSync(path.join(data, 'status', 'broken.json'), 'not json');
    writeFileSync(path.join(data, 'status', 'b.json.123.tmp'), file('tmp'));
    mkdirSync(path.join(data, 'status', 'folder.json'));
    const all = await readAllStatus(data);
    expect(all.map((s) => s.session).sort()).toEqual(['a', 'b']);
  });
});

describe('cost ledgers', () => {
  const ledger = (session: string) =>
    JSON.stringify({ session, marks: [{ ts: '2026-12-14T10:00:00.000Z', costUsd: 1 }] });

  it('reads every ledger, skipping what is not one', async () => {
    expect(await readCostLedgers(data)).toEqual([]);
    mkdirSync(path.join(data, 'costs'));
    writeFileSync(path.join(data, 'costs', 'a.json'), ledger('a'));
    writeFileSync(path.join(data, 'costs', 'broken.json'), '{"marks"');
    writeFileSync(path.join(data, 'costs', 'a.json.12.tmp'), ledger('tmp'));
    expect((await readCostLedgers(data)).map((l) => l.session)).toEqual(['a']);
  });

  it('removes the ledgers nothing wrote for longer than the limit', async () => {
    mkdirSync(path.join(data, 'costs'));
    const now = Date.now();
    for (const [name, ageDays] of [
      ['old.json', 91],
      ['new.json', 30],
    ] as const) {
      const file = path.join(data, 'costs', name);
      writeFileSync(file, ledger(name));
      const t = (now - ageDays * 86_400_000) / 1000;
      utimesSync(file, t, t);
    }
    await removeOldCostLedgers(data, now, 90 * 86_400_000);
    expect(readdirSync(path.join(data, 'costs'))).toEqual(['new.json']);
  });
});

describe('localDay', () => {
  it("names the day of this machine's time zone, late in the evening included", () => {
    expect(localDay(new Date(2026, 11, 14, 23, 30).toISOString())).toBe('2026-12-14');
    expect(localDay(new Date(2026, 0, 2, 0, 5).toISOString())).toBe('2026-01-02');
  });
});

describe('writeStatusFile', () => {
  it('keeps figures where the status line keeps them, read back the same', async () => {
    const file = { session: 'probe-1', ts: '2026-12-15T10:00:00.000Z', fiveHour: { used: 12 } };
    await writeStatusFile(data, file);
    expect(await readSessionStatus(data, 'probe-1')).toEqual(file);
  });

  it('refuses a session id that is not a file name', async () => {
    await expect(
      writeStatusFile(data, { session: '../x', ts: '2026-12-15T10:00:00.000Z' }),
    ).rejects.toThrow();
  });
});
