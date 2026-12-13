import { describe, expect, it } from 'vitest';

import { HOST, wsl } from '../domain/environment.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import type { Result } from '../result.js';
import { addProject, findProject, removeProject, type NewProject } from './projects.js';
import { addTicket, editTicket, findTicket } from './tickets.js';

const NOW = '2026-01-01T00:00:00.000Z';
const windowsRules = { caseInsensitive: true };

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function add(existing: Project[], input: Partial<NewProject> & { name: string }, id = input.name) {
  return addProject(
    existing,
    { path: `C:\\work\\${input.name}`, environment: HOST, ...input },
    { id, now: NOW, rules: windowsRules },
  );
}

describe('addProject', () => {
  it('derives a key and keeps the optional base branch', () => {
    expect(value(add([], { name: 'web-shop', baseBranch: 'main' }))).toEqual({
      id: 'web-shop',
      key: 'WEBSHO',
      name: 'web-shop',
      environment: HOST,
      path: 'C:\\work\\web-shop',
      baseBranch: 'main',
      createdAt: NOW,
    });
  });

  it('never takes the key of a GitHub link', () => {
    const linked = { ...value(add([], { name: 'shop' })), github: { repo: 'o/r', key: 'APP' } };
    expect(value(add([linked], { name: 'app', path: 'C:\\other' })).key).toBe('APPB');
  });

  it('makes a derived key unique', () => {
    const first = value(add([], { name: 'app' }));
    expect(value(add([first], { name: 'App 2', path: 'C:\\other' })).key).toBe('APPB');
  });

  it('refuses the same folder twice, ignoring case and trailing separator on the host', () => {
    const first = value(add([], { name: 'alpha', path: 'C:\\Work\\A' }));
    expect(add([first], { name: 'beta', path: 'c:\\work\\a\\' })).toEqual({
      ok: false,
      error: 'This folder is already registered as project "alpha".',
    });
  });

  it('treats the same Linux path in two distributions as two projects', () => {
    const first = value(add([], { name: 'alpha', path: '/home/user/a', environment: wsl('One') }));
    expect(add([first], { name: 'beta', path: '/home/user/a', environment: wsl('Two') }).ok).toBe(
      true,
    );
  });

  it('keeps Linux paths case-sensitive inside WSL', () => {
    const first = value(add([], { name: 'alpha', path: '/home/user/A', environment: wsl('One') }));
    expect(add([first], { name: 'beta', path: '/home/user/a', environment: wsl('One') }).ok).toBe(
      true,
    );
  });

  it.each([
    [{ name: '  ' }, 'A project needs a name.'],
    [{ name: 'x1' }, 'Cannot derive a key from "x1"; give one.'],
    [{ name: 'p', key: 'a1' }, 'A key is 2 to 10 letters, e.g. APP.'],
  ])('refuses %j', (input, error) => {
    expect(add([], input)).toEqual({ ok: false, error });
  });

  it('refuses a duplicate name or key', () => {
    const first = value(add([], { name: 'app', key: 'APP' }));
    expect(add([first], { name: 'APP', path: 'C:\\x' })).toEqual({
      ok: false,
      error: 'A project named "APP" already exists.',
    });
    expect(add([first], { name: 'other', key: 'app', path: 'C:\\y' })).toEqual({
      ok: false,
      error: 'The key APP is already used.',
    });
  });
});

describe('findProject', () => {
  it('finds by key, name or id, ignoring case', () => {
    const p = value(add([], { name: 'web', key: 'WEB' }, 'id-1'));
    expect(findProject([p], 'web')).toBe(p);
    expect(findProject([p], 'WEB')).toBe(p);
    expect(findProject([p], 'id-1')).toBe(p);
    expect(findProject([p], 'nope')).toBeUndefined();
  });
});

describe('tickets', () => {
  const app = value(add([], { name: 'app', key: 'APP' }));
  const web = value(add([app], { name: 'web', key: 'WEB' }));
  const projects = [app, web];

  function ticket(refs: string[], tickets: Ticket[] = []): Ticket {
    return value(addTicket(tickets, projects, { projectRefs: refs, title: ' Fix login ' }, NOW));
  }

  it('numbers a ticket after its home project and trims the title', () => {
    const first = ticket(['web', 'app']);
    expect(first.ref).toEqual({ source: 'local', id: 'WEB-1' });
    expect(first.title).toBe('Fix login');
    expect(first.projectIds).toEqual(['web', 'app']);
    expect(ticket(['web'], [first]).ref.id).toBe('WEB-2');
  });

  it('refuses an unknown project and an empty title', () => {
    expect(addTicket([], projects, { projectRefs: ['nope'], title: 't' }, NOW)).toEqual({
      ok: false,
      error: 'No project "nope".',
    });
    expect(addTicket([], projects, { projectRefs: ['app'], title: ' ' }, NOW)).toEqual({
      ok: false,
      error: 'A ticket needs a title.',
    });
  });

  it('finds a ticket ignoring case', () => {
    const t = ticket(['app']);
    expect(findTicket([t], 'app-1')).toBe(t);
  });

  it('adds and removes projects but never the last one', () => {
    const t = ticket(['app']);
    const both = value(editTicket(t, projects, { addProjects: ['web'] }, 'later'));
    expect(both.projectIds).toEqual(['app', 'web']);
    expect(both.updatedAt).toBe('later');
    expect(editTicket(t, projects, { removeProjects: ['app'] }, NOW)).toEqual({
      ok: false,
      error: 'A ticket needs at least one project.',
    });
  });

  it('adds projects to a GitHub issue but leaves its text to GitHub', () => {
    const issue: Ticket = { ...ticket(['app']), ref: { source: 'github', id: 'EXR-4' } };
    expect(value(editTicket(issue, projects, { addProjects: ['web'] }, NOW)).projectIds).toEqual([
      'app',
      'web',
    ]);
    expect(editTicket(issue, projects, { title: 'New' }, NOW)).toEqual({
      ok: false,
      error: 'EXR-4 is a GitHub issue: change its title or text on GitHub.',
    });
  });

  it('closes once and refuses to close again', () => {
    const closed = value(editTicket(ticket(['app']), projects, { state: 'closed' }, NOW));
    expect(closed.state).toBe('closed');
    expect(editTicket(closed, projects, { state: 'closed' }, NOW)).toEqual({
      ok: false,
      error: 'APP-1 is already closed.',
    });
  });

  it('refuses to remove a project with open tickets unless forced', () => {
    const open = ticket(['app']);
    expect(removeProject(projects, [open], 'app', false)).toEqual({
      ok: false,
      error: 'Project APP has 1 open ticket(s) (APP-1); close them or force the removal.',
    });
    expect(value(removeProject(projects, [open], 'app', true)).remaining).toEqual([web]);
  });
});
