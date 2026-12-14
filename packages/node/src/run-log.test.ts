import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { appendRunLog } from './run-log.js';

let data: string;
beforeEach(() => {
  data = mkdtempSync(path.join(os.tmpdir(), 'dranops-runs-'));
});
afterEach(() => {
  rmSync(data, { recursive: true, force: true });
});

describe('appendRunLog', () => {
  it('adds one line per job to runs.jsonl, creating the folder', async () => {
    const folder = path.join(data, 'new');
    await appendRunLog(folder, { instanceId: 'a' });
    await appendRunLog(folder, { instanceId: 'b' });
    const lines = readFileSync(path.join(folder, 'runs.jsonl'), 'utf8').split('\n');
    expect(lines).toEqual(['{"instanceId":"a"}', '{"instanceId":"b"}', '']);
  });
});
