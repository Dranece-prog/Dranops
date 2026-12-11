import { describe, expect, it } from 'vitest';

import { HOST, formatEnvironment, parseEnvironment, wsl } from './environment.js';
import { deriveProjectKey, uniqueProjectKey } from './project.js';
import { nextLocalTicketId, type Ticket } from './ticket.js';

describe('environment', () => {
  it.each([
    ['host', HOST],
    ['wsl:Ubuntu-22.04', wsl('Ubuntu-22.04')],
  ])('round-trips %s', (text, env) => {
    expect(parseEnvironment(text)).toEqual(env);
    expect(formatEnvironment(env)).toBe(text);
  });

  it.each(['', 'windows', 'wsl:', 'wsl:has space', 'wsl:a/b', 'wsl:a\\b'])('refuses %j', (text) => {
    expect(parseEnvironment(text)).toBeUndefined();
  });
});

describe('project keys', () => {
  it.each([
    ['web-shop', 'WEBSHO'],
    ['Api', 'API'],
    ['élan 2', 'ELAN'],
  ])('derives %j as %s', (name, key) => {
    expect(deriveProjectKey(name)).toBe(key);
  });

  it('needs at least two letters', () => {
    expect(deriveProjectKey('a1')).toBeUndefined();
  });

  it('appends a letter when the key is taken', () => {
    expect(uniqueProjectKey('APP', new Set())).toBe('APP');
    expect(uniqueProjectKey('APP', new Set(['APP']))).toBe('APPB');
    expect(uniqueProjectKey('APP', new Set(['APP', 'APPB']))).toBe('APPC');
  });
});

function ticket(id: string): Ticket {
  return {
    ref: { source: 'local', id },
    title: 't',
    body: '',
    state: 'open',
    projectIds: ['p1'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('nextLocalTicketId', () => {
  it('starts at 1', () => {
    expect(nextLocalTicketId('APP', [])).toBe('APP-1');
  });

  it('follows the highest id of the same key, never reusing a gap', () => {
    const existing = [ticket('APP-1'), ticket('APP-7'), ticket('WEB-30')];
    expect(nextLocalTicketId('APP', existing)).toBe('APP-8');
  });
});
