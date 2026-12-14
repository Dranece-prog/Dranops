import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  applyRecords,
  EMPTY_TRANSCRIPT,
  isDelegating,
  isMidTurn,
  pendingQuestion,
  runningTool,
  type TranscriptState,
} from './transcript-state.js';

/** Records of a fabricated fixture; malformed lines are skipped like the real reader does. */
function fixture(name: string): unknown[] {
  const text = readFileSync(new URL(`../fixtures/${name}.jsonl`, import.meta.url), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as unknown);
}

function read(...names: string[]): TranscriptState {
  return names.reduce((state, name) => applyRecords(state, fixture(name)), EMPTY_TRANSCRIPT);
}

describe('transcript state', () => {
  it('reads a finished turn: not mid-turn, answer time, title, cwd, branch', () => {
    const state = read('finished');
    expect(isMidTurn(state)).toBe(false);
    expect(state.lastTurnEndAt).toBe('2026-01-01T10:00:09.500Z');
    expect(state.title).toBe('Listing project files');
    expect(state.cwd).toBe('C:\\work\\project-a');
    expect(state.gitBranch).toBe('main');
    expect(state.openTools).toEqual({});
    expect(pendingQuestion(state)).toBeUndefined();
  });

  it('stays mid-turn after a compaction whose summary carries an older time', () => {
    // Seen on a real session: the summary record written after compact_boundary
    // is a user record dated before the last real prompt.
    const state = read('compacted');
    expect(state.lastPromptAt).toBe('2026-01-01T10:10:00.000Z');
    expect(isMidTurn(state)).toBe(true);
    expect(state.compactions).toBe(1);
  });

  describe('commands the agent CLI answers itself', () => {
    const turn = [
      {
        type: 'user',
        timestamp: '2026-01-01T10:00:00.000Z',
        message: { role: 'user', content: 'hi' },
      },
      {
        type: 'assistant',
        timestamp: '2026-01-01T10:00:05.000Z',
        message: {
          role: 'assistant',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'ok' }],
        },
      },
      { type: 'system', subtype: 'turn_duration', timestamp: '2026-01-01T10:00:05.100Z' },
    ];
    const user = (at: string, content: string) => ({
      type: 'user',
      timestamp: at,
      message: { role: 'user', content },
    });

    it('is not mid-turn after /compact: its output closes the command', () => {
      // Seen on a real session (agent CLI 2.1.337): the command and its output are
      // two ordinary user records and no turn end follows them.
      const state = applyRecords(EMPTY_TRANSCRIPT, [
        ...turn,
        user('2026-01-01T10:01:00.000Z', '<command-name>/compact</command-name>'),
        user('2026-01-01T10:01:11.000Z', '<local-command-stdout>Compacted</local-command-stdout>'),
      ]);
      expect(isMidTurn(state)).toBe(false);
    });

    it('is still mid-turn while the command runs, and for a command that asks the model', () => {
      const running = applyRecords(EMPTY_TRANSCRIPT, [
        ...turn,
        user('2026-01-01T10:01:00.000Z', '<command-name>/compact</command-name>'),
      ]);
      expect(isMidTurn(running)).toBe(true);
      const custom = applyRecords(EMPTY_TRANSCRIPT, [
        ...turn,
        user('2026-01-01T10:01:00.000Z', '<command-name>/review</command-name>'),
      ]);
      expect(isMidTurn(custom)).toBe(true);
    });

    it('is mid-turn again at the next real prompt', () => {
      const state = applyRecords(EMPTY_TRANSCRIPT, [
        ...turn,
        user('2026-01-01T10:01:00.000Z', '<local-command-stdout>Compacted</local-command-stdout>'),
        user('2026-01-01T10:02:00.000Z', 'go on'),
      ]);
      expect(isMidTurn(state)).toBe(true);
    });
  });

  describe('last answer', () => {
    const answer = (at: string, text: string, extra: Record<string, unknown> = {}) => ({
      type: 'assistant',
      timestamp: at,
      ...extra,
      message: { role: 'assistant', content: [{ type: 'text', text }] },
    });

    it('keeps the text of the latest answer', () => {
      expect(read('finished').lastAnswer).toBe('There is one file: README.md.');
      const state = applyRecords(read('finished'), [
        answer('2026-01-01T10:01:00.000Z', 'Now there are two.'),
      ]);
      expect(state.lastAnswer).toBe('Now there are two.');
    });

    it("ignores a sub-agent's text and keeps a long answer's end", () => {
      const state = applyRecords(read('finished'), [
        answer('2026-01-01T10:01:00.000Z', 'From a sub-agent', { isSidechain: true }),
      ]);
      expect(state.lastAnswer).toBe('There is one file: README.md.');
      const long = applyRecords(EMPTY_TRANSCRIPT, [
        answer('2026-01-01T10:01:00.000Z', `${'a'.repeat(5000)}END`),
      ]);
      expect(long.lastAnswer?.length).toBe(4000);
      expect(long.lastAnswer?.endsWith('END')).toBe(true);
    });
  });

  it('records an interruption by the user instead of a new prompt', () => {
    // The agent CLI writes the interruption as an ordinary user record.
    const state = read('interrupted');
    expect(state.interruptedAt).toBe('2026-01-01T10:00:20.000Z');
    expect(state.lastPromptAt).toBe('2026-01-01T10:00:00.000Z');
    expect(isMidTurn(state)).toBe(false);
    expect(state.openTools).toEqual({});
  });

  it('forgets the interruption at the next prompt', () => {
    const state = applyRecords(read('interrupted'), [
      {
        type: 'user',
        timestamp: '2026-01-01T10:05:00.000Z',
        message: { role: 'user', content: 'Run only the core tests' },
      },
    ]);
    expect(state.interruptedAt).toBeUndefined();
    expect(isMidTurn(state)).toBe(true);
  });

  it('sees an unanswered question tool while the turn is open', () => {
    const state = read('question');
    expect(isMidTurn(state)).toBe(true);
    expect(pendingQuestion(state)).toEqual({
      tool: 'AskUserQuestion',
      since: '2026-01-01T11:00:04.000Z',
    });
  });

  it('clears the question once its result arrives', () => {
    const state = read('question', 'question-answered');
    expect(pendingQuestion(state)).toBeUndefined();
    expect(runningTool(state)).toEqual({ tool: 'Write', since: '2026-01-01T11:01:03.000Z' });
    expect(Object.values(state.openTools)).toEqual([
      { name: 'Write', at: '2026-01-01T11:01:03.000Z' },
    ]);
  });

  it('records an API failure, cleared by the next prompt', () => {
    const failed = read('api-error');
    expect(failed.failure).toEqual({ reason: 'overloaded', at: '2026-01-01T12:00:02.000Z' });
    const retried = applyRecords(failed, [
      {
        type: 'user',
        timestamp: '2026-01-01T12:01:00.000Z',
        message: { role: 'user', content: 'try again' },
      },
    ]);
    expect(retried.failure).toBeUndefined();
    expect(retried.lastPromptAt).toBe('2026-01-01T12:01:00.000Z');
  });

  it('follows a moved conversation, counts compactions, keeps the title the user set', () => {
    const state = read('moved');
    expect(state.continuedIn).toBe('00000000-0000-4000-8000-000000000002');
    expect(state.compactions).toBe(1);
    expect(state.title).toBe('Refactor of the parser');
    expect(isMidTurn(state)).toBe(false);
  });

  it('ignores meta text, sub-agent records, unknown records and non-objects', () => {
    const state = read('meta-and-noise');
    expect(state.lastPromptAt).toBeUndefined();
    expect(state.lastTurnEndAt).toBeUndefined();
    expect(state.lastRecordAt).toBe('2026-01-01T14:00:03.000Z');
  });

  it('gives the same state whatever the batching', () => {
    const records = [...fixture('question'), ...fixture('question-answered'), ...fixture('moved')];
    const oneByOne = records.reduce<TranscriptState>(
      (s, r) => applyRecords(s, [r]),
      EMPTY_TRANSCRIPT,
    );
    expect(oneByOne).toEqual(applyRecords(EMPTY_TRANSCRIPT, records));
  });
});

describe('isDelegating', () => {
  const use = (id: string, name: string) => ({
    type: 'assistant',
    timestamp: '2026-01-01T11:00:00.000Z',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] },
  });
  const result = (id: string) => ({
    type: 'user',
    timestamp: '2026-01-01T11:30:00.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] },
  });

  it('sees a sub-agent at work while a delegation call is open, under either name', () => {
    expect(isDelegating(applyRecords(EMPTY_TRANSCRIPT, [use('t1', 'Agent')]))).toBe(true);
    expect(isDelegating(applyRecords(EMPTY_TRANSCRIPT, [use('t1', 'Task')]))).toBe(true);
    expect(isDelegating(applyRecords(EMPTY_TRANSCRIPT, [use('t1', 'Bash')]))).toBe(false);
    expect(isDelegating(applyRecords(EMPTY_TRANSCRIPT, [use('t1', 'Agent'), result('t1')]))).toBe(
      false,
    );
  });

  // The agent CLI may run a sub-agent in the background: the call answers at
  // once, the turn ends, and the sub-agent reports later.
  const launched = (id: string, agent: string) => ({
    ...result(id),
    timestamp: '2026-01-01T11:00:02.000Z',
    toolUseResult: { isAsync: true, status: 'async_launched', agentId: agent },
  });
  const turnEnd = {
    type: 'system',
    subtype: 'turn_duration',
    timestamp: '2026-01-01T11:00:05.000Z',
  };
  const notification = (agent: string, status: string, note = '') => ({
    type: 'user',
    timestamp: '2026-01-01T11:00:09.000Z',
    origin: { kind: 'task-notification' },
    message: {
      role: 'user',
      content: `<task-notification>\n<task-id>${agent}</task-id>\n<status>${status}</status>\n${note}<result>…</result>\n</task-notification>`,
    },
  });
  const handBack = (agent: string) => ({
    type: 'user',
    timestamp: '2026-01-01T11:20:00.000Z',
    origin: { kind: 'peer', from: agent, handback: true },
    message: { role: 'user', content: 'Another Claude session sent a message: done' },
  });
  const delegating = (...records: unknown[]) =>
    isDelegating(
      applyRecords(EMPTY_TRANSCRIPT, [
        use('t1', 'Agent'),
        launched('t1', 'a1'),
        turnEnd,
        ...records,
      ]),
    );

  it('sees a sub-agent launched in the background at work after the turn ended', () => {
    expect(delegating()).toBe(true);
  });

  it('sees it done when it hands its report back, or its task ends', () => {
    expect(delegating(handBack('a1'))).toBe(false);
    expect(delegating(notification('a1', 'completed'))).toBe(false);
    expect(delegating(notification('a1', 'failed'))).toBe(false);
    expect(delegating(handBack('a2'))).toBe(true);
  });

  it('keeps it at work when its task stopped only to wait for work of its own', () => {
    const interim =
      '<note>This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.</note>\n';
    expect(delegating(notification('a1', 'completed', interim))).toBe(true);
    expect(delegating(notification('a1', 'completed', interim), handBack('a1'))).toBe(false);
  });
});
