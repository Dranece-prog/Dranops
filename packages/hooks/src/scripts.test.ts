import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
