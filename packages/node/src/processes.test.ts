import { describe, expect, it } from 'vitest';

import {
  hostProcesses,
  parseProcStat,
  parseStartLines,
  pidExists,
  processTable,
  type StartTimes,
} from './processes.js';

describe('pidExists', () => {
  it('sees the current process and not a pid that cannot exist', () => {
    expect(pidExists(process.pid)).toBe(true);
    expect(pidExists(2 ** 30)).toBe(false);
  });
});

describe('processTable', () => {
  const exists = (alive: number[]) => (pids: readonly number[]) =>
    Promise.resolve(pids.map((p) => alive.includes(p)));

  it('says a pid reused by a later process is not the declared one', async () => {
    const table = processTable(exists([10, 11]), () =>
      Promise.resolve(
        new Map([
          [10, 500n],
          [11, 700n],
        ]),
      ),
    );
    await expect(
      table.check([
        { pid: 10, start: 500n },
        { pid: 11, start: 600n },
        { pid: 12, start: 1n },
        { pid: 10 },
      ]),
    ).resolves.toEqual([true, false, false, true]);
  });

  it('reads start times once per pid, again after the pid disappeared', async () => {
    let calls = 0;
    let alive = [10];
    const startTimes: StartTimes = (pids) => {
      calls++;
      return Promise.resolve(new Map(pids.map((p) => [p, 500n])));
    };
    const table = processTable(
      (pids) => Promise.resolve(pids.map((p) => alive.includes(p))),
      startTimes,
    );
    await table.check([{ pid: 10, start: 500n }]);
    await table.check([{ pid: 10, start: 500n }]);
    expect(calls).toBe(1);
    alive = [];
    await table.check([{ pid: 10, start: 500n }]);
    alive = [10];
    await table.check([{ pid: 10, start: 500n }]);
    expect(calls).toBe(2);
  });

  it('falls back to existence when start times cannot be read', async () => {
    const table = processTable(exists([10]), () => Promise.reject(new Error('no access')));
    await expect(table.check([{ pid: 10, start: 1n }])).resolves.toEqual([true]);
  });
});

describe('start time parsing', () => {
  it('reads field 22 of /proc/<pid>/stat even when the name has spaces and parentheses', () => {
    const fields = Array.from({ length: 30 }, (_, i) => String(i + 3));
    fields[19] = '36623';
    expect(parseProcStat(`2201 (my (odd) name) ${fields.join(' ')}`)).toBe(36623n);
    expect(parseProcStat('')).toBeUndefined();
  });

  it('reads "<pid> <start>" lines and ignores the rest', () => {
    expect(parseStartLines('13580 134414600665704734\r\n\r\nwarning\n4 ?\n')).toEqual(
      new Map([[13580, 134414600665704734n]]),
    );
  });
});

describe('hostProcesses', () => {
  it('confirms the current process with its real start time', async () => {
    const table = hostProcesses();
    const [unchecked] = await table.check([{ pid: process.pid }]);
    expect(unchecked).toBe(true);
    // A start time that is certainly wrong is refused where the platform can read it.
    const [wrong] = await table.check([{ pid: process.pid, start: 1n }]);
    expect(wrong).toBe(process.platform === 'darwin');
  }, 30_000);
});
