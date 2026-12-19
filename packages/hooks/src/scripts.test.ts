import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const SESSION = '00000000-0000-4000-8000-000000000001';

let data: string;
beforeEach(() => {
  data = mkdtempSync(path.join(os.tmpdir(), 'dranops hooks '));
});
afterEach(() => {
  rmSync(data, { recursive: true, force: true });
});

function run(name: string, input: string, args: string[] = []) {
  return spawnSync(process.execPath, [script(name), data, ...args], {
    input,
    encoding: 'utf8',
    env: { ...process.env, DRANOPS_INSTANCE: 'inst-1' },
  });
}

describe('session-event hook', () => {
  const hook = (extra: object) => JSON.stringify({ session_id: SESSION, cwd: '/w', ...extra });
  const lines = () =>
    readFileSync(path.join(data, 'events', `${SESSION}.jsonl`), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);

  it('appends one line per event, with the instance, and prints nothing', () => {
    const first = run(
      'session-event.mjs',
      hook({ hook_event_name: 'UserPromptSubmit', prompt_id: 'p1' }),
    );
    run('session-event.mjs', hook({ hook_event_name: 'PermissionRequest', tool_name: 'Write' }));
    run('session-event.mjs', hook({ hook_event_name: 'Stop', background_tasks: [{}, {}] }));
    expect([first.status, first.stdout, first.stderr]).toEqual([0, '', '']);
    expect(lines()).toMatchObject([
      { event: 'UserPromptSubmit', instance: 'inst-1', promptId: 'p1', cwd: '/w' },
      { event: 'PermissionRequest', tool: 'Write' },
      { event: 'Stop', background: 2 },
    ]);
    // What the user typed is never copied.
    expect(JSON.stringify(lines())).not.toContain('prompt"');
  });

  it.each([['not json'], ['{}'], [JSON.stringify({ session_id: '../escape' })]])(
    'exits 0 and writes nothing on %s',
    (input) => {
      const result = run('session-event.mjs', input);
      expect([result.status, result.stdout]).toEqual([0, '']);
      expect(readdirSync(data)).toEqual([]);
    },
  );
});

describe('status-line script', () => {
  const status = JSON.stringify({
    session_id: SESSION,
    model: { display_name: 'Model' },
    cost: { total_cost_usd: 0.5 },
    context_window: { used_percentage: 10 },
    rate_limits: { five_hour: { used_percentage: 58, resets_at: 1 } },
  });

  it('keeps cost, context and quotas and shows nothing without a user line', () => {
    const result = run('status-line.mjs', status);
    expect([result.status, result.stdout]).toEqual([0, '']);
    const kept = JSON.parse(
      readFileSync(path.join(data, 'status', `${SESSION}.json`), 'utf8'),
    ) as unknown;
    expect(kept).toMatchObject({
      instance: 'inst-1',
      model: 'Model',
      costUsd: 0.5,
      contextPercent: 10,
      fiveHour: { used: 58, resetsAt: 1 },
    });
    expect(readdirSync(path.join(data, 'status'))).toEqual([`${SESSION}.json`]);
  });

  describe('cost ledger', () => {
    const file = () => path.join(data, 'costs', `${SESSION}.json`);
    const ledger = () =>
      JSON.parse(readFileSync(file(), 'utf8')) as {
        instance?: string;
        marks: { ts: string; costUsd: number }[];
      };
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const seed = (marks: { ts: string; costUsd: number }[]) => {
      mkdirSync(path.dirname(file()), { recursive: true });
      writeFileSync(file(), JSON.stringify({ session: SESSION, instance: 'inst-1', marks }));
    };

    it('starts with the running cost and the instance', () => {
      run('status-line.mjs', status);
      const kept = ledger();
      expect(kept.instance).toBe('inst-1');
      expect(kept.marks.map((m) => m.costUsd)).toEqual([0.5]);
      expect(readdirSync(path.join(data, 'costs'))).toEqual([`${SESSION}.json`]);
    });

    it('keeps a mark a quarter of an hour after the one before the last', () => {
      seed([
        { ts: ago(40), costUsd: 0.1 },
        { ts: ago(20), costUsd: 0.2 },
      ]);
      run('status-line.mjs', status);
      expect(ledger().marks.map((m) => m.costUsd)).toEqual([0.1, 0.2, 0.5]);
    });

    it('moves the last mark forward within the quarter of an hour', () => {
      const first = ago(10);
      seed([
        { ts: first, costUsd: 0.1 },
        { ts: ago(5), costUsd: 0.2 },
      ]);
      run('status-line.mjs', status);
      const marks = ledger().marks;
      expect(marks.map((m) => m.costUsd)).toEqual([0.1, 0.5]);
      expect(marks[0]?.ts).toBe(first);
    });

    it('writes nothing when the cost did not change, or is not given', () => {
      const marks = [{ ts: ago(30), costUsd: 0.5 }];
      seed(marks);
      run('status-line.mjs', status);
      expect(ledger().marks).toEqual(marks);
      rmSync(file());
      run('status-line.mjs', JSON.stringify({ session_id: SESSION }));
      expect(() => readFileSync(file())).toThrow();
    });
  });

  it("shows the user's own line unchanged, fed with the same input", () => {
    const command = `"${process.execPath}" -e "process.stdin.on('data',d=>process.stdout.write('mine '+JSON.parse(d).model.display_name))"`;
    const result = run('status-line.mjs', status, [Buffer.from(command).toString('base64')]);
    expect(result.stdout).toBe('mine Model');
  });

  it("still runs the user's line when the input is unreadable", () => {
    const command = `"${process.execPath}" -e "process.stdout.write('mine')"`;
    const result = run('status-line.mjs', 'garbage', [Buffer.from(command).toString('base64')]);
    expect([result.status, result.stdout]).toEqual([0, 'mine']);
  });
});
