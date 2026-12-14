import { describe, expect, it } from 'vitest';

import { HOST } from '../domain/environment.js';
import type { HookState } from './events.js';
import type { SessionFacts } from './session.js';
import { sessionStatus } from './status.js';

const NOW = '2026-01-01T12:00:00.000Z';
const ago = (seconds: number): string => new Date(Date.parse(NOW) - seconds * 1000).toISOString();

function facts(extra: Partial<SessionFacts>): SessionFacts {
  return { sessionId: 's', environment: HOST, alive: true, midTurn: false, ...extra };
}

describe('sessionStatus (transcript only)', () => {
  it.each<[string, Partial<SessionFacts>, string | undefined, object]>([
    [
      '1. process gone → ended',
      { alive: false, midTurn: true, lastActivityAt: ago(5) },
      undefined,
      { status: 'ended', since: ago(5) },
    ],
    [
      '2. API failure → blocked',
      { failure: { reason: 'overloaded', at: ago(30) } },
      undefined,
      { status: 'blocked', since: ago(30), detail: 'overloaded' },
    ],
    [
      '3. open question tool → needs-you:question',
      { midTurn: true, pendingQuestion: { tool: 'AskUserQuestion', since: ago(40) } },
      undefined,
      { status: 'needs-you:question', since: ago(40), detail: 'AskUserQuestion' },
    ],
    [
      '4. mid-turn with a recent write → working',
      { midTurn: true, lastActivityAt: ago(60) },
      undefined,
      { status: 'working' },
    ],
    [
      '5. mid-turn, silent more than 15 min → needs-you:interrupted',
      { midTurn: true, lastActivityAt: ago(16 * 60) },
      undefined,
      { status: 'needs-you:interrupted', since: ago(16 * 60) },
    ],
    [
      '6. answer newer than the last look → unread',
      { lastAnswerAt: ago(120) },
      ago(600),
      { status: 'unread', since: ago(120) },
    ],
    [
      '7. otherwise → idle',
      { lastAnswerAt: ago(600) },
      ago(120),
      { status: 'idle', since: ago(600) },
    ],
  ])('%s', (_name, input, seenAt, expected) => {
    expect(sessionStatus(facts(input), seenAt, NOW)).toEqual(expected);
  });

  it('lets "working" expire after 90 s without a write', () => {
    const quiet = facts({ midTurn: true, lastActivityAt: ago(91), lastAnswerAt: ago(3000) });
    expect(sessionStatus(quiet, ago(1000), NOW).status).toBe('idle');
  });

  it('keeps a silent session working while a tool call runs, up to 15 min', () => {
    const building = facts({
      midTurn: true,
      lastActivityAt: ago(300),
      runningTool: { tool: 'Bash', since: ago(300) },
    });
    expect(sessionStatus(building, undefined, NOW)).toEqual({ status: 'working', detail: 'Bash' });
    const stuck = {
      ...building,
      lastActivityAt: ago(1000),
      runningTool: { tool: 'Bash', since: ago(1000) },
    };
    expect(sessionStatus(stuck, undefined, NOW).status).toBe('needs-you:interrupted');
  });

  it('treats a finished turn as unread when never seen, not as waiting', () => {
    expect(sessionStatus(facts({ lastAnswerAt: ago(10) }), undefined, NOW).status).toBe('unread');
  });

  it('says needs-you at once when the user stopped the turn', () => {
    const stopped = facts({ interruptedAt: ago(5), lastActivityAt: ago(5) });
    expect(sessionStatus(stopped, undefined, NOW)).toEqual({
      status: 'needs-you:interrupted',
      since: ago(5),
    });
  });

  it('checks the process before anything else', () => {
    const gone = facts({ alive: false, failure: { reason: 'x', at: ago(1) } });
    expect(sessionStatus(gone, undefined, NOW).status).toBe('ended');
  });

  it('does not end a session whose process cannot be checked', () => {
    expect(sessionStatus(facts({ alive: 'unknown' }), undefined, NOW).status).toBe('idle');
  });
});

describe('sessionStatus (with hook events)', () => {
  const hook = (extra: Partial<HookState>): HookState => ({
    ended: false,
    background: 0,
    ...extra,
  });

  it.each<[string, Partial<SessionFacts>, Partial<HookState>, string | undefined, object]>([
    [
      '1. session-end event → ended, though the process was seen',
      { lastActivityAt: ago(20) },
      { ended: true, lastEventAt: ago(10) },
      undefined,
      { status: 'ended', since: ago(10) },
    ],
    [
      '2. API failure → blocked, whatever the events say',
      { failure: { reason: 'overloaded', at: ago(30) } },
      { lastWorkAt: ago(31), lastEventAt: ago(31) },
      undefined,
      { status: 'blocked', since: ago(30), detail: 'overloaded' },
    ],
    [
      '3. permission asked, transcript silent since → needs-you:permission',
      { midTurn: true, lastActivityAt: ago(41) },
      { permission: { tool: 'Write', since: ago(40) }, lastWorkAt: ago(41), lastEventAt: ago(40) },
      undefined,
      { status: 'needs-you:permission', since: ago(40), detail: 'Write' },
    ],
    [
      '4. open question tool → needs-you:question',
      { midTurn: true, pendingQuestion: { tool: 'AskUserQuestion', since: ago(40) } },
      { lastWorkAt: ago(40), lastEventAt: ago(40) },
      undefined,
      { status: 'needs-you:question', since: ago(40), detail: 'AskUserQuestion' },
    ],
    [
      '5. work event newer than the last stop → working, with the running tool',
      { lastActivityAt: ago(200) },
      {
        lastWorkAt: ago(5),
        lastEventAt: ago(5),
        lastStopAt: ago(300),
        runningTool: { tool: 'Bash', since: ago(5) },
      },
      undefined,
      { status: 'working', detail: 'Bash' },
    ],
    [
      '6. mid-turn by the events, silent more than 15 min → needs-you:interrupted',
      { lastActivityAt: ago(17 * 60) },
      { lastWorkAt: ago(16 * 60), lastEventAt: ago(16 * 60) },
      undefined,
      { status: 'needs-you:interrupted', since: ago(16 * 60) },
    ],
    [
      '7. end of turn newer than the last look → unread',
      { lastActivityAt: ago(120) },
      { lastWorkAt: ago(130), lastStopAt: ago(120), lastEventAt: ago(120) },
      ago(600),
      { status: 'unread', since: ago(120) },
    ],
    [
      '8. otherwise → idle',
      { lastActivityAt: ago(600) },
      { lastWorkAt: ago(610), lastStopAt: ago(600), lastEventAt: ago(600) },
      ago(120),
      { status: 'idle', since: ago(600) },
    ],
  ])('%s', (_name, input, events, seenAt, expected) => {
    expect(sessionStatus(facts(input), seenAt, NOW, hook(events))).toEqual(expected);
  });

  it('drops the permission once the transcript moves on (answered or refused)', () => {
    const moved = facts({ midTurn: true, lastActivityAt: ago(30) });
    const asked = hook({
      permission: { tool: 'Write', since: ago(40) },
      lastWorkAt: ago(41),
      lastEventAt: ago(40),
    });
    expect(sessionStatus(moved, undefined, NOW, asked).status).toBe('working');
  });

  it('tolerates a write in the second the permission is asked', () => {
    const same = facts({ midTurn: true, lastActivityAt: ago(39.5) });
    const asked = hook({
      permission: { since: ago(40) },
      lastWorkAt: ago(41),
      lastEventAt: ago(40),
    });
    expect(sessionStatus(same, undefined, NOW, asked)).toEqual({
      status: 'needs-you:permission',
      since: ago(40),
    });
  });

  it('puts a permission before a question and after a failure', () => {
    const both = facts({
      midTurn: true,
      lastActivityAt: ago(50),
      pendingQuestion: { tool: 'AskUserQuestion', since: ago(50) },
    });
    const asked = hook({ permission: { tool: 'Bash', since: ago(40) }, lastEventAt: ago(40) });
    expect(sessionStatus(both, undefined, NOW, asked).status).toBe('needs-you:permission');
    const failed = { ...both, failure: { reason: 'x', at: ago(1) } };
    expect(sessionStatus(failed, undefined, NOW, asked).status).toBe('blocked');
  });

  it('lets "working" expire after 90 s without an event or a write', () => {
    const quiet = hook({ lastWorkAt: ago(91), lastEventAt: ago(91) });
    expect(sessionStatus(facts({ lastActivityAt: ago(95) }), ago(10), NOW, quiet).status).toBe(
      'idle',
    );
    const written = facts({ lastActivityAt: ago(30) });
    expect(sessionStatus(written, ago(10), NOW, quiet).status).toBe('working');
  });

  it('keeps a silent session working while a tool runs, up to 15 min', () => {
    const building = hook({
      lastWorkAt: ago(300),
      lastEventAt: ago(300),
      runningTool: { tool: 'Bash', since: ago(300) },
    });
    expect(sessionStatus(facts({ lastActivityAt: ago(300) }), undefined, NOW, building)).toEqual({
      status: 'working',
      detail: 'Bash',
    });
  });

  it('is not working after the end of the turn, even with tasks left in the background', () => {
    const served = hook({
      lastWorkAt: ago(20),
      lastStopAt: ago(10),
      lastEventAt: ago(10),
      background: 1,
    });
    expect(sessionStatus(facts({ lastActivityAt: ago(10) }), ago(5), NOW, served)).toEqual({
      status: 'idle',
      since: ago(10),
      detail: '1 background task',
    });
  });

  it('falls back to the transcript when no event arrived', () => {
    const v1 = facts({ midTurn: true, lastActivityAt: ago(30) });
    expect(sessionStatus(v1, undefined, NOW, hook({}))).toEqual({ status: 'working' });
  });

  it('is not ended when the same session started again after its end', () => {
    const resumed = hook({ ended: false, lastStopAt: ago(5), lastEventAt: ago(5) });
    expect(sessionStatus(facts({}), ago(1), NOW, resumed).status).toBe('idle');
  });
});

describe('a question asked through the permission circuit', () => {
  it('is a question, not a permission', () => {
    const asking = facts({
      midTurn: true,
      lastActivityAt: ago(41),
      pendingQuestion: { tool: 'AskUserQuestion', since: ago(41) },
    });
    const events: HookState = {
      ended: false,
      background: 0,
      permission: { tool: 'AskUserQuestion', since: ago(40) },
      lastEventAt: ago(40),
    };
    expect(sessionStatus(asking, undefined, NOW, events)).toEqual({
      status: 'needs-you:question',
      since: ago(41),
      detail: 'AskUserQuestion',
    });
  });
});

describe('a session that delegates to a sub-agent', () => {
  const delegating = facts({
    midTurn: true,
    runningTool: { tool: 'Agent', since: ago(40 * 60) },
    delegating: true,
    // The sub-agent thinks between writes; its last one was five minutes ago.
    lastActivityAt: ago(5 * 60),
  });

  it('is working while its sub-agent writes, however long the delegation', () => {
    expect(sessionStatus(delegating, undefined, NOW)).toEqual({
      status: 'working',
      detail: 'Agent',
    });
  });

  it('was interrupted once the sub-agent too has been silent for long', () => {
    expect(
      sessionStatus({ ...delegating, lastActivityAt: ago(20 * 60) }, undefined, NOW),
    ).toMatchObject({ status: 'needs-you:interrupted' });
  });

  it('is not working on an old tool call alone', () => {
    const plain = { ...delegating, delegating: false };
    expect(sessionStatus(plain, undefined, NOW).status).not.toBe('working');
  });

  // The agent CLI may run the sub-agent in the background: the turn has ended.
  const waiting = facts({
    midTurn: false,
    delegating: true,
    lastAnswerAt: ago(60),
    lastActivityAt: ago(5 * 60),
  });

  it('is working after its turn while a sub-agent it launched in the background works', () => {
    expect(sessionStatus(waiting, undefined, NOW)).toEqual({ status: 'working' });
  });

  it('is no longer working once that sub-agent too has been silent for long', () => {
    expect(
      sessionStatus({ ...waiting, lastActivityAt: ago(20 * 60) }, undefined, NOW).status,
    ).not.toBe('working');
  });
});
