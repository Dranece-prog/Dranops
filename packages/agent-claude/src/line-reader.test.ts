import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { completeLines, readAppended } from './line-reader.js';
import { applyRecords, EMPTY_TRANSCRIPT, type TranscriptState } from './transcript-state.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops-reader-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const bytes = (s: string) => new TextEncoder().encode(s);

describe('completeLines', () => {
  it('keeps the unfinished last line for later', () => {
    expect(completeLines(bytes('{"a":1}\n{"b":'))).toEqual({ lines: ['{"a":1}'], consumed: 8 });
  });

  it('consumes nothing without a newline', () => {
    expect(completeLines(bytes('{"a":'))).toEqual({ lines: [], consumed: 0 });
  });
});

describe('readAppended', () => {
  it('reads only what was appended, and a half-written line once it is complete', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, '{"n":1}\n{"n":');
    const first = await readAppended(file, 0);
    expect(first.records).toEqual([{ n: 1 }]);
    appendFileSync(file, '2}\n{"n":3}\n');
    const second = await readAppended(file, first.offset);
    expect(second.records).toEqual([{ n: 2 }, { n: 3 }]);
    expect(second.reset).toBe(false);
    await expect(readAppended(file, second.offset)).resolves.toMatchObject({ records: [] });
  });

  it('keeps a multi-byte character split across two writes intact', async () => {
    const file = path.join(dir, 't.jsonl');
    const line = bytes('{"t":"é"}\n');
    const cut = line.indexOf(0xc3) + 1; // inside the two bytes of "é"
    writeFileSync(file, line.subarray(0, cut));
    const first = await readAppended(file, 0);
    appendFileSync(file, line.subarray(cut));
    const second = await readAppended(file, first.offset);
    expect([...first.records, ...second.records]).toEqual([{ t: 'é' }]);
  });

  it('restarts from the beginning when the file shrank', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, '{"n":1}\n{"n":2}\n');
    const first = await readAppended(file, 0);
    writeFileSync(file, '{"n":9}\n');
    await expect(readAppended(file, first.offset)).resolves.toMatchObject({
      records: [{ n: 9 }],
      reset: true,
    });
  });

  it('counts invalid lines instead of failing', async () => {
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, '{"n":1}\nnot json\n\n{"n":2}\n');
    await expect(readAppended(file, 0)).resolves.toMatchObject({
      records: [{ n: 1 }, { n: 2 }],
      skipped: 1,
    });
  });

  it('reads a missing file as empty', async () => {
    await expect(readAppended(path.join(dir, 'none.jsonl'), 0)).resolves.toMatchObject({
      records: [],
      reset: false,
    });
  });

  it('gives the same state read in one pass or in many small appends', async () => {
    const source = ['finished', 'question', 'question-answered', 'moved']
      .map((n) => readFileSync(new URL(`../fixtures/${n}.jsonl`, import.meta.url)))
      .reduce((a, b) => Buffer.concat([a, b]));
    const whole = path.join(dir, 'whole.jsonl');
    writeFileSync(whole, source);
    const once = applyRecords(EMPTY_TRANSCRIPT, (await readAppended(whole, 0)).records);

    const growing = path.join(dir, 'growing.jsonl');
    writeFileSync(growing, '');
    let state: TranscriptState = EMPTY_TRANSCRIPT;
    let offset = 0;
    for (let i = 0; i < source.length; i += 37) {
      appendFileSync(growing, source.subarray(i, i + 37));
      const step = await readAppended(growing, offset);
      state = applyRecords(state, step.records);
      offset = step.offset;
    }
    expect(state).toEqual(once);
  });
});
