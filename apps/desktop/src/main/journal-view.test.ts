import type { Journal } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { InstanceView } from '../shared/contract.js';
import { journalView } from './journal-view.js';

const view = (id: string, extra: Partial<InstanceView> = {}): InstanceView => ({
  key: `k-${id}`,
  instanceId: id,
  sessionId: `s-${id}`,
  environment: 'host',
  status: 'idle',
  ...extra,
});

describe('journalView', () => {
  it('names each instance as the list does, and keeps its key to open it', () => {
    const journal: Journal = {
      day: '2026-12-15',
      done: [
        {
          instanceId: 'dev',
          ticket: { source: 'local', id: 'WEB-1' },
          reports: [{ step: 'plan', outcome: 'done' }],
          gates: [],
          notes: ['Found it.'],
          costUsd: 0.5,
        },
        { instanceId: 'gone', reports: [], gates: [], notes: [], costUsd: 2 },
      ],
      waiting: {
        proposals: 2,
        gates: [{ instanceId: 'dev', step: 'plan' }],
        needsYou: ['free'],
        reminders: [
          {
            id: 'e1',
            day: '2026-12-10',
            kind: 'reminder',
            text: 'Call',
            createdAt: '2026-12-10T08:00:00.000Z',
          },
        ],
      },
      entries: [
        {
          id: 'e2',
          day: '2026-12-15',
          kind: 'meeting',
          text: 'Review',
          createdAt: '2026-12-15T08:00:00.000Z',
          doneAt: '2026-12-15T10:00:00.000Z',
        },
      ],
    };
    const instances = [view('dev', { ticketId: 'WEB-1' }), view('free', { title: 'Free session' })];
    expect(journalView(journal, instances, '2026-12-15')).toEqual({
      day: '2026-12-15',
      today: '2026-12-15',
      done: [
        {
          label: 'WEB-1',
          key: 'k-dev',
          reports: [{ step: 'plan', outcome: 'done' }],
          gates: [],
          notes: ['Found it.'],
          costUsd: 0.5,
        },
        { label: 'gone', reports: [], gates: [], notes: [], costUsd: 2 },
      ],
      waiting: {
        proposals: 2,
        gates: [{ label: 'WEB-1', key: 'k-dev', step: 'plan' }],
        needsYou: [{ label: 'Free session', key: 'k-free' }],
        reminders: [{ id: 'e1', day: '2026-12-10', kind: 'reminder', text: 'Call', done: false }],
      },
      entries: [{ id: 'e2', day: '2026-12-15', kind: 'meeting', text: 'Review', done: true }],
    });
  });
});
