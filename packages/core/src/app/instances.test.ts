import { describe, expect, it } from 'vitest';

import type { SessionFacts } from '../agent/session.js';
import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import {
  findInstance,
  followMoves,
  isRunning,
  MAX_TICKET_BODY,
  planStart,
  ticketPrompt,
} from './instances.js';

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
      },
    });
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

describe('ticketPrompt', () => {
  const rate: Ticket = { ...ticket('APP-1', ['a']), title: 'Rate limit', body: 'Limit to 10/s.\n' };

  it('asks for the ticket to be handled', () => {
    expect(ticketPrompt(rate)).toBe(
      'Work on ticket APP-1: Rate limit\n\nLimit to 10/s.\n\n' +
        'Analyse the ticket, then carry it out. Ask me whenever something is unclear or a choice is mine to make.',
    );
  });

  it("gives the ticket as context of the user's own request", () => {
    const prompt = ticketPrompt(rate, { request: 'Only review it.', otherFolders: ['/work/b'] });
    expect(prompt).toBe(
      'This session is about ticket APP-1: Rate limit\n\nLimit to 10/s.\n\n' +
        'The ticket also concerns these folders:\n- /work/b\n\nOnly review it.',
    );
  });

  it('says when there is no description and cuts a huge one', () => {
    expect(ticketPrompt({ ...rate, body: '  ' })).toContain('\n\n(no description)\n\n');
    const huge = ticketPrompt({ ...rate, body: 'x'.repeat(MAX_TICKET_BODY + 5) });
    expect(huge).toContain('[description cut by Dranops: too long]');
    expect(huge.length).toBeLessThan(MAX_TICKET_BODY + 500);
  });
});
