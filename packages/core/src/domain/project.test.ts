import { describe, expect, it } from 'vitest';

import { detachedTickets, isDetachedTicket, type Project } from './project.js';
import type { Ticket } from './ticket.js';

const project = (id: string, key: string, links: Partial<Project> = {}): Project => ({
  id,
  key,
  name: key.toLowerCase(),
  environment: { kind: 'host' },
  path: `C:\\work\\${key.toLowerCase()}`,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...links,
});

const ticket = (source: Ticket['ref']['source'], id: string): Ticket => ({
  ref: { source, id },
  title: id,
  body: '',
  state: 'open',
  projectIds: ['p1'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('isDetachedTicket', () => {
  it('is a ticket of a service no project reads its key from any more', () => {
    // The project moved from a Linear team to an Asana project.
    const projects = [
      project('p1', 'API', { tracker: { service: 'asana', scope: '123', key: 'TSK' } }),
    ];
    expect(isDetachedTicket(ticket('linear', 'ENG-4'), projects)).toBe(true);
    expect(isDetachedTicket(ticket('asana', 'TSK-2'), projects)).toBe(false);
    // Unlinked from GitHub.
    expect(isDetachedTicket(ticket('github', 'WEB-12'), projects)).toBe(true);
    // Dranops' own tickets are never detached.
    expect(isDetachedTicket(ticket('local', 'API-1'), projects)).toBe(false);
  });

  it('reads the link on any project, not only the ticket’s own', () => {
    const projects = [
      project('p1', 'API'),
      project('p2', 'WEB', {
        github: { repo: 'example-owner/web', key: 'WEB' },
        tracker: { service: 'linear', scope: 'ENG', key: 'ENG' },
      }),
    ];
    expect(isDetachedTicket(ticket('github', 'WEB-12'), projects)).toBe(false);
    expect(isDetachedTicket(ticket('linear', 'ENG-4'), projects)).toBe(false);
    // The same key under another service is not that service's link.
    expect(isDetachedTicket(ticket('asana', 'ENG-4'), projects)).toBe(true);
  });

  it('counts the open ones among a list', () => {
    const projects = [project('p1', 'API')];
    const closed = { ...ticket('linear', 'ENG-5'), state: 'closed' as const };
    expect(
      detachedTickets([ticket('linear', 'ENG-4'), closed, ticket('local', 'API-1')], projects).map(
        (t) => t.ref.id,
      ),
    ).toEqual(['ENG-4']);
  });
});
