import { describe, expect, it } from 'vitest';

import type { SessionFacts } from '../agent/session.js';
import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import { adoptSession, focusTarget } from './adopt.js';

const NOW = '2026-01-02T00:00:00.000Z';
const rules = { caseInsensitive: true };

function project(id: string, key: string, path: string, environment = HOST): Project {
  return { id, key, name: key.toLowerCase(), environment, path, createdAt: NOW };
}
const app = project('a', 'APP', 'C:\\work\\app');
const linux = project('c', 'LIN', '/home/user/lin', wsl('Ubuntu'));
const projects = [app, linux];

function ticket(id: string, projectIds: string[], state: Ticket['state'] = 'open'): Ticket {
  return {
    ref: { source: 'local', id },
    title: id,
    body: '',
    state,
    projectIds,
    createdAt: NOW,
    updatedAt: NOW,
  };
}
const tickets = [ticket('APP-1', ['a']), ticket('APP-2', ['a'], 'closed'), ticket('LIN-1', ['c'])];

function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return {
    sessionId,
    environment: HOST,
    cwd: 'C:\\work\\app\\src',
    alive: true,
    midTurn: false,
    ...extra,
  };
}

function instance(id: string, sessionIds: string[]): Instance {
  return {
    id,
    projectIds: ['a'],
    sessionIds,
    environment: HOST,
    cwd: 'C:\\work\\app',
    state: 'active',
    createdAt: NOW,
    lastSeenAt: NOW,
  };
}

const base = { projects, tickets, instances: [], id: 'new-id', now: NOW, rules };

describe('adoptSession', () => {
  it('makes an instance of the session, in the project its folder belongs to', () => {
    expect(adoptSession({ ...base, session: facts('s-1') })).toEqual({
      ok: true,
      value: {
        id: 'new-id',
        projectIds: ['a'],
        sessionIds: ['s-1'],
        environment: HOST,
        cwd: 'C:\\work\\app\\src',
        folders: [{ projectId: 'a', path: 'C:\\work\\app\\src', worktree: false }],
        state: 'active',
        createdAt: NOW,
        lastSeenAt: NOW,
        adopted: true,
      },
    });
  });

  it('takes a ticket of that project', () => {
    const adopted = adoptSession({ ...base, session: facts('s-1'), ticket: 'app-1' });
    expect(adopted.ok && adopted.value.ticket).toEqual({ source: 'local', id: 'APP-1' });
  });

  it('keeps a session outside any project, without a ticket', () => {
    const adopted = adoptSession({ ...base, session: facts('s-1', { cwd: 'D:\\elsewhere' }) });
    expect(adopted.ok && adopted.value.projectIds).toEqual([]);
    expect(adopted.ok && adopted.value.folders).toBeUndefined();
  });

  it('records the folder of a Windows session on a WSL project as a Linux path', () => {
    const session = facts('s-1', { cwd: '\\\\wsl.localhost\\Ubuntu\\home\\user\\lin\\docs' });
    const adopted = adoptSession({ ...base, session, ticket: 'LIN-1' });
    expect(adopted.ok && adopted.value.folders).toEqual([
      { projectId: 'c', path: '/home/user/lin/docs', worktree: false },
    ]);
    expect(adopted.ok && adopted.value.cwd).toBe(session.cwd);
  });

  it('refuses a session that already belongs to an instance', () => {
    const instances = [instance('abcdef1234', ['s-0', 's-1'])];
    expect(adoptSession({ ...base, instances, session: facts('s-1') })).toEqual({
      ok: false,
      error: 'Session s-1 already belongs to instance abcdef12.',
    });
  });

  it('refuses a session whose folder is unknown', () => {
    const unknownFolder: SessionFacts = {
      sessionId: 's-1',
      environment: HOST,
      alive: true,
      midTurn: false,
    };
    expect(adoptSession({ ...base, session: unknownFolder })).toEqual({
      ok: false,
      error: 'The folder of session s-1 is unknown: it cannot be adopted.',
    });
  });

  it('refuses an unknown or closed ticket, or one of another project', () => {
    const session = facts('s-1');
    expect(adoptSession({ ...base, session, ticket: 'APP-9' })).toEqual({
      ok: false,
      error: 'No ticket APP-9.',
    });
    expect(adoptSession({ ...base, session, ticket: 'APP-2' })).toEqual({
      ok: false,
      error: 'APP-2 is closed: reopen it first.',
    });
    expect(adoptSession({ ...base, session, ticket: 'LIN-1' })).toEqual({
      ok: false,
      error: 'LIN-1 does not concern project APP.',
    });
    const outside = facts('s-1', { cwd: 'D:\\elsewhere' });
    expect(adoptSession({ ...base, session: outside, ticket: 'APP-1' })).toEqual({
      ok: false,
      error: 'Session s-1 works in no registered project: a ticket needs one.',
    });
  });
});

describe('focusTarget', () => {
  it('gives the process of a running session on Windows', () => {
    expect(focusTarget(facts('s-1', { pids: [42, 43] }))).toEqual({ ok: true, value: 42 });
  });

  it('says why a session cannot be brought to front', () => {
    expect(focusTarget(facts('s-1', { alive: false, pids: [42] }))).toEqual({
      ok: false,
      error: 'Session s-1 is not running.',
    });
    expect(focusTarget(facts('s-1', { environment: wsl('Ubuntu'), pids: [42] }))).toEqual({
      ok: false,
      error: 'Session s-1 runs inside WSL: its window cannot be found from Windows.',
    });
    expect(focusTarget(facts('s-1', { pids: [] }))).toEqual({
      ok: false,
      error: 'The process of session s-1 is unknown.',
    });
  });
});
