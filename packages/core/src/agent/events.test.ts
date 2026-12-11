import { describe, expect, it } from 'vitest';

import { hookState, parseEvents, type HookEvent } from './events.js';

const at = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const ev = (event: string, s: number, extra: Partial<HookEvent> = {}): HookEvent => ({
  event,
  ts: at(s),
  promptId: 'p1',
  ...extra,
});

describe('parseEvents', () => {
  it('reads a missing or empty file as no events', () => {
    expect(parseEvents('')).toEqual([]);
    expect(parseEvents('\n\n')).toEqual([]);
  });

  it('skips a half-written or foreign line and keeps the rest', () => {
    const text = `${JSON.stringify(ev('Stop', 1))}\n{"ev\n[1]\n{"event":2}\n{"event":"X","ts":"t","tool":5}\n${JSON.stringify(ev('SessionEnd', 2))}\n{"event":"Pre`;
    expect(parseEvents(text).map((e) => e.event)).toEqual(['Stop', 'SessionEnd']);
  });
});

describe('hookState', () => {
  const asked = [
    ev('UserPromptSubmit', 1),
    ev('PreToolUse', 2, { tool: 'Write', toolUseId: 't1' }),
    ev('PermissionRequest', 3, { tool: 'Write' }),
  ];

  it('sees a pending permission with the tool, from the request on', () => {
    expect(hookState(asked).permission).toEqual({ tool: 'Write', since: at(3) });
    const notified = [...asked, ev('Notification', 9, { notification: 'permission_prompt' })];
    expect(hookState(notified).permission).toEqual({ tool: 'Write', since: at(3) });
  });

  it.each([
    ['the tool ran', ev('PostToolUse', 12, { toolUseId: 't1' })],
    ['the tool failed', ev('PostToolUseFailure', 12, { toolUseId: 't1' })],
    ['the turn ended', ev('Stop', 12)],
    ['a new prompt came', ev('UserPromptSubmit', 12)],
    ['the session ended', ev('SessionEnd', 12)],
  ])('drops the permission once %s', (_name, next) => {
    expect(hookState([...asked, next]).permission).toBeUndefined();
  });

  it('knows the running tool until its result', () => {
    expect(hookState(asked.slice(0, 2)).runningTool).toEqual({ tool: 'Write', since: at(2) });
    const done = [...asked.slice(0, 2), ev('PostToolUse', 4, { toolUseId: 't1' })];
    expect(hookState(done).runningTool).toBeUndefined();
  });

  it('orders by time, not by the order lines were written', () => {
    const shuffled = [
      ev('Stop', 9),
      ev('PreToolUse', 2, { tool: 'Bash', toolUseId: 't' }),
      ev('UserPromptSubmit', 1),
    ];
    const state = hookState(shuffled);
    expect(state.runningTool).toBeUndefined();
    expect(state.lastStopAt).toBe(at(9));
  });

  it('is ended after SessionEnd, not after a restart of the same session', () => {
    expect(hookState([ev('SessionEnd', 1)]).ended).toBe(true);
    expect(hookState([ev('SessionEnd', 1), ev('SessionStart', 2)]).ended).toBe(false);
  });

  it('keeps the number of background tasks at the end of the turn', () => {
    expect(hookState([ev('Stop', 1, { background: 2 })]).background).toBe(2);
  });
});
