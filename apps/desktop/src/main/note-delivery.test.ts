import type { Note } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { InstanceView } from '../shared/contract.js';
import { notesToType } from './note-delivery.js';

const view = (key: string, status: InstanceView['status'], extra: Partial<InstanceView> = {}) =>
  ({
    key,
    instanceId: key,
    sessionId: `s-${key}`,
    environment: 'host',
    status,
    ...extra,
  }) as InstanceView;

const note = (id: string, to: string, text: string, extra: Partial<Note> = {}): Note => ({
  id,
  createdAt: `2026-01-01T10:0${id.slice(-1)}:00.000Z`,
  text,
  author: 'agent',
  instanceId: to,
  to,
  from: 'master',
  ...extra,
});

describe('notesToType', () => {
  const notes = [
    note('n2', 'a', 'Then run the tests.'),
    note('n1', 'a', 'Rename it.'),
    note('n3', 'b', 'Wait for WEB-1.'),
    note('n4', 'c', 'Nothing yet.'),
    note('n0', 'a', 'Old.', { deliveredAt: '2026-01-01T09:00:00.000Z' }),
  ];

  it('types the notes of a session at its prompt once it is not working, oldest first', () => {
    const typed = notesToType({
      views: [view('a', 'idle'), view('b', 'working'), view('c', 'unread')],
      notes,
      ready: () => true,
      language: 'en',
    });
    expect(typed).toEqual([
      {
        key: 'a',
        ids: ['n1', 'n2'],
        line: 'The master of this feature sent these notes: Rename it. | Then run the tests.',
      },
      { key: 'c', ids: ['n4'], line: 'The master of this feature sent these notes: Nothing yet.' },
    ]);
  });

  it('holds them while the session asks the user something, or is not ready in the app', () => {
    expect(
      notesToType({
        views: [view('a', 'needs-you:question'), view('c', 'idle')],
        notes,
        ready: (key) => key !== 'c',
        language: 'en',
      }),
    ).toEqual([]);
  });

  it("leaves a child following a workflow to its next step's prompt, until the workflow is done", () => {
    const running = view('a', 'idle', {
      workflow: { stage: 'execution', next: 'run', steps: [] },
    });
    expect(notesToType({ views: [running], notes, ready: () => true, language: 'fr' })).toEqual([]);
    const finished = view('a', 'idle', {
      workflow: { stage: 'done', next: 'finished', steps: [] },
    });
    expect(
      notesToType({ views: [finished], notes, ready: () => true, language: 'fr' })[0]?.line,
    ).toBe(
      'Le master de cette fonctionnalité a envoyé ces notes : Rename it. | Then run the tests.',
    );
  });
});
