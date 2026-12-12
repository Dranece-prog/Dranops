import { describe, expect, it } from 'vitest';

import type { SessionFacts } from '../agent/session.js';
import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import { markSeen, matchSessions, projectForCwd, sessionRows } from './sessions.js';

const rules = { caseInsensitive: true };
const NOW = '2026-01-01T12:00:00.000Z';

function project(key: string, path: string, environment = HOST): Project {
  return { id: key, key, name: key.toLowerCase(), environment, path, createdAt: NOW };
}

const outer = project('MONO', 'C:\\work\\mono');
const inner = project('PKG', 'C:\\work\\mono\\packages\\pkg');
const linux = project('LIN', '/home/user/app', wsl('Ubuntu'));

describe('projectForCwd', () => {
  it('picks the deepest project containing the folder', () => {
    expect(projectForCwd([outer, inner], HOST, 'C:\\work\\mono\\packages\\pkg\\src', rules)).toBe(
      inner,
    );
    expect(projectForCwd([outer, inner], HOST, 'C:\\work\\mono\\docs', rules)).toBe(outer);
  });

  it('ignores letter case on a case-insensitive host', () => {
    expect(projectForCwd([outer], HOST, 'c:\\WORK\\Mono', rules)).toBe(outer);
  });

  it('does not match a sibling folder sharing a prefix', () => {
    expect(projectForCwd([outer], HOST, 'C:\\work\\monolith', rules)).toBeUndefined();
  });

  it('matches a Windows session on a WSL project, whatever UNC form it recorded', () => {
    for (const cwd of [
      '\\\\wsl.localhost\\Ubuntu\\home\\user\\app\\src',
      '\\\\wsl$\\ubuntu\\home\\user\\app',
      '//wsl.localhost/Ubuntu/home/user/app/',
    ]) {
      expect(projectForCwd([linux], HOST, cwd, rules)).toBe(linux);
    }
    // Linux paths keep their letter case.
    const otherCase = '\\\\wsl.localhost\\Ubuntu\\home\\user\\App';
    expect(projectForCwd([linux], HOST, otherCase, rules)).toBeUndefined();
  });

  it('only matches projects of the same environment', () => {
    expect(projectForCwd([linux], HOST, '/home/user/app', rules)).toBeUndefined();
    expect(projectForCwd([linux], wsl('Ubuntu'), '/home/user/app/src', rules)).toBe(linux);
  });
});

function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return { sessionId, environment: HOST, alive: true, midTurn: false, ...extra };
}

describe('sessionRows', () => {
  it('puts what needs the user first, the oldest wait first, and attaches projects', () => {
    const rows = sessionRows(
      [
        facts('idle-1', { cwd: 'C:\\work\\mono', lastAnswerAt: '2026-01-01T09:00:00.000Z' }),
        facts('q-new', {
          pendingQuestion: { tool: 'AskUserQuestion', since: '2026-01-01T11:00:00.000Z' },
        }),
        facts('ended', { alive: false }),
        facts('q-old', {
          pendingQuestion: { tool: 'AskUserQuestion', since: '2026-01-01T10:00:00.000Z' },
        }),
      ],
      [outer],
      [{ sessionId: 'idle-1', seenAt: '2026-01-01T09:30:00.000Z' }],
      NOW,
      rules,
    );
    expect(rows.map((r) => [r.facts.sessionId, r.status.status, r.project?.key])).toEqual([
      ['q-old', 'needs-you:question', undefined],
      ['q-new', 'needs-you:question', undefined],
      ['idle-1', 'idle', 'MONO'],
      ['ended', 'ended', undefined],
    ]);
  });
});

describe('sessionRows with instances', () => {
  const instance = (state: Instance['state'], sessionIds: string[]): Instance => ({
    id: 'inst-1',
    projectIds: ['MONO'],
    sessionIds,
    environment: HOST,
    cwd: 'C:\\work\\mono',
    state,
    createdAt: NOW,
    lastSeenAt: '2026-01-01T08:00:00.000Z',
  });
  const rows = (all: SessionFacts[], i: Instance) => sessionRows(all, [outer], [], NOW, rules, [i]);

  it('shows one row for an instance whose conversation moved', () => {
    const result = rows(
      [facts('old', { alive: false }), facts('new')],
      instance('active', ['old', 'new']),
    );
    expect(result.map((r) => [r.facts.sessionId, r.instance?.id, r.project?.key])).toEqual([
      ['new', 'inst-1', 'MONO'],
    ]);
  });

  it('keeps an instance whose session left nothing behind', () => {
    const [row] = rows([], instance('active', ['s1']));
    expect(row?.status.status).toBe('ended');
    expect(row?.facts.sessionId).toBe('s1');
  });

  it('shows an instance put aside as such, unless its session runs', () => {
    expect(rows([], instance('sleeping', ['s1']))[0]?.status).toEqual({
      status: 'sleeping',
      since: '2026-01-01T08:00:00.000Z',
    });
    expect(rows([facts('s1')], instance('archived', ['s1']))[0]?.status.status).toBe('idle');
  });
});

describe('seen marks', () => {
  it('replaces an older mark', () => {
    const seen = markSeen([{ sessionId: 'a', seenAt: 'old' }], ['a', 'b'], 'new');
    expect(seen).toEqual([
      { sessionId: 'a', seenAt: 'new' },
      { sessionId: 'b', seenAt: 'new' },
    ]);
  });

  it('matches session ids by a prefix of at least 4 characters', () => {
    const all = [facts('abcd1234'), facts('abce5678')];
    expect(matchSessions(all, 'ABCD').map((f) => f.sessionId)).toEqual(['abcd1234']);
    expect(matchSessions(all, 'abc')).toEqual([]);
  });
});

describe('session figures', () => {
  const NOW = '2026-01-01T00:00:00.000Z';
  const rules = { caseInsensitive: false };
  const session = (id: string): SessionFacts => ({
    sessionId: id,
    environment: HOST,
    alive: true,
    midTurn: false,
  });
  const reading = (id: string, seconds: number, costUsd = 0.5, contextPercent = 40) => ({
    session: id,
    ts: new Date(Date.parse(NOW) - seconds * 1000).toISOString(),
    costUsd,
    contextPercent,
  });

  it('attach the cost and the context of a recent reading', () => {
    const [row] = sessionRows(
      [session('a')],
      [],
      [],
      NOW,
      rules,
      [],
      new Map(),
      new Map([['a', reading('a', 30)]]),
    );
    expect(row?.figures).toEqual({ costUsd: 0.5, contextPercent: 40 });
  });

  it('keep the cost but not a context that is no longer being updated', () => {
    const [row] = sessionRows(
      [session('a')],
      [],
      [],
      NOW,
      rules,
      [],
      new Map(),
      new Map([['a', reading('a', 3600)]]),
    );
    expect(row?.figures).toEqual({ costUsd: 0.5 });
  });

  it('are absent for a session Dranops did not start', () => {
    const [row] = sessionRows([session('a')], [], [], NOW, rules);
    expect(row?.figures).toBeUndefined();
  });
});
