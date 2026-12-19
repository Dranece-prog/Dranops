import { describe, expect, it } from 'vitest';

import type { TrackerLink } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import type { Result } from '../result.js';
import {
  mergeTracker,
  trackerServerState,
  trackerSetupCommand,
  parseTrackerReply,
  trackerLink,
  trackerPrompt,
  trackerTickets,
  trackerTools,
  TRACKER_ISSUE_LIMIT,
} from './trackers.js';

const NOW = '2026-03-15T12:00:00Z';
const LINEAR: TrackerLink = { service: 'linear', scope: 'SHOP', key: 'SHOP' };
const ASANA: TrackerLink = { service: 'asana', scope: 'Web shop', key: 'WEB' };

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function error<T>(result: Result<T>): string {
  if (result.ok) throw new Error('expected a failure');
  return result.error;
}

/** What the agent CLI prints with `--output-format json`, around the reply. */
const envelope = (reply: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 4,
    result: reply,
    total_cost_usd: 0.006,
    ...extra,
  });

// Fabricated, in the shape the prompt asks for.
const LINEAR_ITEMS = [
  {
    id: 'SHOP-7',
    title: 'Cart badge shows the wrong count',
    description: 'Test ticket. Two items show as one.',
    done: false,
    labels: ['Bug'],
    assignees: ['User A'],
    url: 'https://linear.example.com/issue/SHOP-7',
    createdAt: '2026-03-01T09:00:00Z',
    updatedAt: '2026-03-10T09:00:00Z',
  },
  {
    id: 'SHOP-3',
    title: 'Rename the settings page',
    description: '',
    done: true,
    labels: [],
    assignees: [],
    url: 'https://linear.example.com/issue/SHOP-3',
    createdAt: '2026-02-01T09:00:00Z',
    updatedAt: '2026-03-12T09:00:00Z',
  },
];

const ASANA_ITEMS = [
  {
    id: '1100000000000002',
    title: 'Export orders as a file',
    description: 'Test ticket.',
    done: false,
    labels: [],
    assignees: [],
    url: 'https://asana.example.com/task/1100000000000002',
    createdAt: '2026-03-02T09:00:00Z',
    updatedAt: '2026-03-03T09:00:00Z',
  },
  {
    id: '1100000000000001',
    title: 'Fix the footer links',
    done: true,
    updatedAt: '2026-03-04T09:00:00Z',
  },
];

describe('trackerLink', () => {
  it('keeps a Linear team key as the ticket key', () => {
    expect(value(trackerLink('linear', 'shop', new Set()))).toEqual(LINEAR);
  });

  it('refuses a Linear team key that is not one, or that is taken', () => {
    expect(error(trackerLink('linear', 'web shop', new Set()))).toContain('team key');
    expect(error(trackerLink('linear', 'SHOP', new Set(['SHOP'])))).toContain('already used');
  });

  it('refuses another key for a Linear team: its issues already have one', () => {
    expect(error(trackerLink('linear', 'SHOP', new Set(), 'ABC'))).toContain('SHOP');
  });

  it('derives an Asana key from the project name, or takes the given one', () => {
    expect(value(trackerLink('asana', 'Web shop', new Set()))).toEqual({
      service: 'asana',
      scope: 'Web shop',
      key: 'WEBSHO',
    });
    expect(value(trackerLink('asana', 'Web shop', new Set(), 'web'))).toEqual(ASANA);
    expect(value(trackerLink('asana', 'Web shop', new Set(['WEBSHO']))).key).toBe('WEBSHOB');
  });

  it('refuses an empty scope and a bad or taken Asana key', () => {
    expect(error(trackerLink('asana', '  ', new Set()))).toContain('project');
    expect(error(trackerLink('asana', 'Web', new Set(), 'w1'))).toContain('2 to 10 letters');
    expect(error(trackerLink('asana', 'Web', new Set(['WEB']), 'WEB'))).toContain('already used');
  });
});

describe('trackerPrompt and trackerTools', () => {
  it('asks for the team, the limit, the recently closed and the fields', () => {
    const prompt = trackerPrompt(LINEAR, NOW);
    expect(prompt).toContain('"SHOP"');
    expect(prompt).toContain(String(TRACKER_ISSUE_LIMIT));
    expect(prompt).toContain('2026-03-01');
    for (const field of ['"id"', '"title"', '"done"', '"updatedAt"']) {
      expect(prompt).toContain(field);
    }
    expect(prompt).toContain('only to read');
  });

  it('quotes the Asana project name as data', () => {
    const prompt = trackerPrompt({ ...ASANA, scope: 'Web "shop"' }, NOW);
    expect(prompt).toContain('"Web \\"shop\\""');
  });

  it('allows only the reading tools of the service', () => {
    expect(trackerTools('linear')).toEqual(['mcp__linear__list_issues']);
    expect(trackerTools('asana').every((t) => t.startsWith('mcp__asana'))).toBe(true);
  });
});

describe('parseTrackerReply', () => {
  it('reads a bare array, and one inside a code fence', () => {
    const items = JSON.stringify(LINEAR_ITEMS);
    expect(value(parseTrackerReply(envelope(items)))).toHaveLength(2);
    expect(value(parseTrackerReply(envelope('```json\n' + items + '\n```')))).toHaveLength(2);
    expect(value(parseTrackerReply(envelope('[]')))).toEqual([]);
  });

  it('gives the reason the agent gave when it could not read', () => {
    const reply = envelope('{"error": "no Linear tool is connected"}');
    expect(error(parseTrackerReply(reply))).toContain('no Linear tool is connected');
  });

  it('fails on a run that failed, prose, or output that is not the envelope', () => {
    expect(error(parseTrackerReply(envelope('boom', { is_error: true })))).toContain('boom');
    expect(
      error(parseTrackerReply(envelope('', { subtype: 'error_max_turns', is_error: true }))),
    ).toContain('error_max_turns');
    expect(error(parseTrackerReply(envelope('Here are the issues.')))).toContain('JSON');
    expect(error(parseTrackerReply('not json'))).toContain('agent CLI');
  });
});

describe('trackerTickets', () => {
  it('turns Linear issues into tickets with their own ids', () => {
    const tickets = value(trackerTickets(LINEAR_ITEMS, LINEAR, 'p1', []));
    expect(tickets[0]).toEqual({
      ref: { source: 'linear', id: 'SHOP-7' },
      title: 'Cart badge shows the wrong count',
      body: 'Test ticket. Two items show as one.',
      state: 'open',
      projectIds: ['p1'],
      createdAt: '2026-03-01T09:00:00Z',
      updatedAt: '2026-03-10T09:00:00Z',
      labels: ['Bug'],
      assignees: ['User A'],
      url: 'https://linear.example.com/issue/SHOP-7',
      externalId: 'SHOP-7',
    });
    expect(tickets[1]?.state).toBe('closed');
  });

  it('refuses a Linear issue of another team, and a malformed item', () => {
    const other = [{ ...LINEAR_ITEMS[0], id: 'OPS-1' }];
    expect(error(trackerTickets(other, LINEAR, 'p1', []))).toContain('OPS-1');
    expect(error(trackerTickets([{ id: 'SHOP-1' }], LINEAR, 'p1', []))).toContain('title');
    expect(error(trackerTickets(['x'], LINEAR, 'p1', []))).toContain('not an object');
  });

  it('numbers new Asana tasks by creation, after the highest number used', () => {
    const tickets = value(trackerTickets(ASANA_ITEMS, ASANA, 'p1', []));
    // The second item has no creation date: its update date stands in, so it comes last.
    expect(tickets.map((t) => [t.ref.id, t.externalId])).toEqual([
      ['WEB-1', '1100000000000002'],
      ['WEB-2', '1100000000000001'],
    ]);
    expect(tickets[1]?.createdAt).toBe('2026-03-04T09:00:00Z');
    expect(tickets[1]?.body).toBe('');
  });

  it('keeps the number an Asana task already has', () => {
    const stored: Ticket = {
      ref: { source: 'asana', id: 'WEB-5' },
      title: 'Fix the footer links',
      body: '',
      state: 'open',
      projectIds: ['p1', 'p2'],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      externalId: '1100000000000001',
    };
    const tickets = value(trackerTickets(ASANA_ITEMS, ASANA, 'p1', [stored]));
    expect(tickets.map((t) => t.ref.id)).toEqual(['WEB-6', 'WEB-5']);
  });
});

describe('mergeTracker', () => {
  const ticket = (id: string, state: 'open' | 'closed', extra: Partial<Ticket> = {}): Ticket => ({
    ref: { source: 'linear', id },
    title: id,
    body: '',
    state,
    projectIds: ['p1'],
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  });

  it('takes what was read, closes an open ticket no longer listed, and keeps the rest', () => {
    const local: Ticket = { ...ticket('APP-1', 'open'), ref: { source: 'local', id: 'APP-1' } };
    const stored = [
      local,
      ticket('SHOP-1', 'open', { projectIds: ['p1', 'p2'] }),
      ticket('SHOP-2', 'open'),
      ticket('SHOP-3', 'closed'),
    ];
    const read = [ticket('SHOP-1', 'open', { title: 'renamed' }), ticket('SHOP-9', 'open')];
    const merged = mergeTracker(stored, LINEAR, read, '2026-03-20T00:00:00Z');
    expect(merged.map((t) => [t.ref.id, t.state])).toEqual([
      ['APP-1', 'open'],
      ['SHOP-1', 'open'],
      ['SHOP-2', 'closed'],
      ['SHOP-3', 'closed'],
      ['SHOP-9', 'open'],
    ]);
    expect(merged[1]?.title).toBe('renamed');
    // The other project the user added stays.
    expect(merged[1]?.projectIds).toEqual(['p1', 'p2']);
    expect(merged[2]?.updatedAt).toBe('2026-03-20T00:00:00Z');
  });
});

describe('trackerServerState', () => {
  // As `claude mcp list` prints it.
  const LIST = [
    'Checking MCP server health…',
    '',
    'linear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected',
    'asana: https://mcp.asana.com/v2/mcp (HTTP) - ! Needs authentication',
    'other: npx other-server (stdio) - ✗ Failed to connect',
  ].join('\n');

  it('reads whether the server of the service connects', () => {
    expect(trackerServerState(LIST, 'linear')).toBe('connected');
    expect(trackerServerState(LIST, 'asana')).toBe('signed-out');
    expect(trackerServerState(LIST.replace('linear:', 'other2:'), 'linear')).toBe('missing');
    expect(trackerServerState(LIST.replace('✔ Connected', '✗ Failed to connect'), 'linear')).toBe(
      'failed',
    );
    expect(trackerServerState('No MCP servers configured.', 'asana')).toBe('missing');
  });

  it('gives the command that registers the server', () => {
    expect(trackerSetupCommand('linear')).toBe(
      'claude mcp add --scope local --transport http linear https://mcp.linear.app/mcp',
    );
    expect(trackerSetupCommand('asana')).toContain('https://mcp.asana.com/v2/mcp');
    expect(trackerSetupCommand('asana')).toContain('--client-id');
  });
});
