import { describe, expect, it } from 'vitest';

import type { SessionFacts } from '../agent/session.js';
import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import { findInstance, followMoves, isRunning, onAgentSide, planStart } from './instances.js';

const NOW = '2026-01-02T00:00:00.000Z';

function project(id: string, key: string, environment = HOST): Project {
  return { id, key, name: key.toLowerCase(), environment, path: `/work/${id}`, createdAt: NOW };
}
const app = project('a', 'APP');
const lib = project('b', 'LIB');
const linux = project('c', 'LIN', wsl('Ubuntu'));
const projects = [app, lib, linux];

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
const tickets = [ticket('APP-1', ['a', 'b', 'c']), ticket('APP-2', ['a'], 'closed')];
const here = { environment: HOST, cwd: '/somewhere' };

describe('planStart', () => {
  it('starts a ticket in its home project, with the others of the same side', () => {
    expect(planStart({ ticket: 'app-1' }, projects, tickets, here)).toEqual({
      ok: true,
      value: {
        projectIds: ['a', 'b'],
        ticket: { source: 'local', id: 'APP-1' },
        environment: HOST,
        cwd: '/work/a',
        extraDirs: ['/work/b'],
        leftOut: ['LIN'],
      },
    });
  });

  it('leaves nothing out when every project of the ticket is on one side', () => {
    const sameSide = [ticket('APP-3', ['a', 'b'])];
    const plan = planStart({ ticket: 'APP-3' }, projects, sameSide, here);
    expect(plan.ok && 'leftOut' in plan.value).toBe(false);
  });

  it('starts a ticket in another of its projects when asked', () => {
    expect(planStart({ ticket: 'APP-1', project: 'LIN' }, projects, tickets, here)).toMatchObject({
      value: { projectIds: ['c'], environment: wsl('Ubuntu'), cwd: '/work/c', extraDirs: [] },
    });
  });

  it('starts where the user is without a project or ticket', () => {
    expect(planStart({}, projects, tickets, here)).toEqual({
      ok: true,
      value: { projectIds: [], environment: HOST, cwd: '/somewhere', extraDirs: [] },
    });
  });

  it.each([
    [{ ticket: 'APP-9' }, 'No ticket APP-9.'],
    [{ ticket: 'APP-2' }, 'APP-2 is closed: reopen it first.'],
    [{ project: 'nope' }, 'No project "nope".'],
  ])('refuses %o', (input, error) => {
    expect(planStart(input, projects, tickets, here)).toEqual({ ok: false, error });
  });

  it("adds projects asked for, after the ticket's, and leaves out those not wanted", () => {
    const docs = project('d', 'DOC');
    const all = [...projects, docs];
    expect(
      planStart({ ticket: 'APP-1', add: ['doc'], without: ['LIB'] }, all, tickets, here),
    ).toMatchObject({
      value: { projectIds: ['a', 'd'], extraDirs: ['/work/d'], leftOut: ['LIN'] },
    });
    expect(planStart({ project: 'APP', add: ['LIB', 'APP'] }, all, tickets, here)).toMatchObject({
      value: { projectIds: ['a', 'b'], extraDirs: ['/work/b'] },
    });
    expect(planStart({ project: 'APP', add: ['nope'] }, all, tickets, here)).toEqual({
      ok: false,
      error: 'No project "nope".',
    });
    expect(planStart({ ticket: 'APP-1', without: ['APP'] }, all, tickets, here)).toMatchObject({
      value: { projectIds: ['b'], cwd: '/work/b' },
    });
  });

  it('refuses a project the ticket does not concern', () => {
    const only = [ticket('APP-3', ['a'])];
    expect(planStart({ ticket: 'APP-3', project: 'LIB' }, projects, only, here)).toEqual({
      ok: false,
      error: 'APP-3 does not concern project LIB.',
    });
  });
});

function instance(id: string, sessionIds: string[], ticketId?: string): Instance {
  return {
    id,
    projectIds: [],
    ...(ticketId ? { ticket: { source: 'local', id: ticketId } } : {}),
    sessionIds,
    environment: HOST,
    cwd: '/work',
    state: 'active',
    createdAt: NOW,
    lastSeenAt: NOW,
  };
}
function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return { sessionId, environment: HOST, alive: false, midTurn: false, ...extra };
}

describe('instances and their sessions', () => {
  it('follows a chain of moved conversations', () => {
    const moved = followMoves(
      instance('i', ['s1']),
      [facts('s1', { continuedIn: 's2' }), facts('s2', { continuedIn: 's3' })],
      NOW,
    );
    expect(moved.sessionIds).toEqual(['s1', 's2', 's3']);
  });

  it('is running when any of its sessions runs or cannot be checked', () => {
    const i = instance('i', ['s1', 's2']);
    expect(isRunning(i, [facts('s1'), facts('other', { alive: true })])).toBe(false);
    expect(isRunning(i, [facts('s2', { alive: 'unknown' })])).toBe(true);
  });

  it('finds an instance by ticket or id prefix, refusing doubt', () => {
    const list = [instance('abcd-1', ['x'], 'APP-1'), instance('abcd-2', ['y'])];
    expect(findInstance(list, 'app-1')).toMatchObject({ value: { id: 'abcd-1' } });
    expect(findInstance(list, 'abcd-2')).toMatchObject({ value: { id: 'abcd-2' } });
    expect(findInstance(list, 'abcd')).toMatchObject({ ok: false });
    expect(findInstance(list, 'abc')).toMatchObject({ ok: false });
  });
});

describe('onAgentSide', () => {
  const plan = {
    projectIds: ['a'],
    environment: wsl('Ubuntu'),
    cwd: '/home/user/my app',
    extraDirs: ['/home/user/lib'],
  };

  it('keeps a WSL start inside the distribution on the WSL side', () => {
    expect(onAgentSide(plan, 'wsl')).toEqual({
      environment: wsl('Ubuntu'),
      cwd: '/home/user/my app',
      extraDirs: ['/home/user/lib'],
    });
  });

  it('gives the Windows agent CLI the UNC paths of a WSL project', () => {
    expect(onAgentSide(plan, 'windows')).toEqual({
      environment: HOST,
      cwd: '\\\\wsl.localhost\\Ubuntu\\home\\user\\my app',
      extraDirs: ['\\\\wsl.localhost\\Ubuntu\\home\\user\\lib'],
    });
  });

  it('leaves a host start alone', () => {
    const host = { ...plan, environment: HOST, cwd: 'C:\\w', extraDirs: [] };
    expect(onAgentSide(host, 'wsl')).toEqual({ environment: HOST, cwd: 'C:\\w', extraDirs: [] });
  });
});
