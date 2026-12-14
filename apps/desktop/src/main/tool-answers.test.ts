import { describe, expect, it, vi } from 'vitest';

import { answerTool, type ToolAnswerContext } from './tool-answers.js';
import { demoSource } from './demo-source.js';

function setup() {
  const source = demoSource(() => Date.parse('2026-01-01T10:00:00Z'));
  const notify = vi.fn();
  let n = 0;
  const ctx: ToolAnswerContext = {
    source,
    notify,
    newId: (prefix) => `${prefix}-${String(++n)}`,
    now: () => '2026-01-01T10:00:00.000Z',
  };
  const ask = (name: string, args: unknown, instanceId?: string) =>
    answerTool(name, args, instanceId !== undefined ? { instanceId } : {}, ctx);
  return { source, notify, ask };
}

const json = (text: string): unknown => JSON.parse(text);

describe('answerTool', () => {
  it('refuses a tool it does not have and arguments that do not fit', async () => {
    const { ask } = setup();
    expect(await ask('delete_everything', {})).toEqual({
      text: 'Dranops has no tool delete_everything.',
      isError: true,
    });
    expect(await ask('ticket_detail', {})).toEqual({
      text: '"ticket" is required.',
      isError: true,
    });
  });

  it('reads projects, and instances of one project', async () => {
    const { ask } = setup();
    const projects = json((await ask('list_projects', {})).text) as { key: string }[];
    expect(projects.map((p) => p.key)).toEqual(['WEB', 'API', 'DOCS']);
    const instances = json((await ask('list_instances', { project: 'api' })).text) as {
      projectKey: string;
      instanceId: string;
    }[];
    expect(instances.map((i) => i.instanceId)).toEqual(['demo-0002']);
    expect((await ask('list_instances', { project: 'NOPE' })).text).toBe('No project NOPE.');
  });

  it('reads a ticket, and says when there is none', async () => {
    const { ask } = setup();
    expect(json((await ask('ticket_detail', { ticket: 'WEB-1' })).text)).toMatchObject({
      id: 'WEB-1',
    });
    expect(await ask('ticket_detail', { ticket: 'WEB-99' })).toMatchObject({ isError: true });
  });

  it('turns a proposal into a card the agent can follow, and the user sees as waiting', async () => {
    const { ask, source } = setup();
    const answer = await ask(
      'propose_dispatch',
      { ticket: 'API-2', scope: 'review', reason: 'The fix is ready for review.' },
      'demo-0002',
    );
    expect(answer.text).toBe(
      'Proposed as card card-1. The user decides; read the decision with card_status.',
    );
    expect((await source.cards()).filter((c) => c.id === 'card-1')).toEqual([
      {
        id: 'card-1',
        kind: 'dispatch',
        state: 'waiting',
        createdAt: '2026-01-01T10:00:00.000Z',
        instanceId: 'demo-0002',
        reason: 'The fix is ready for review.',
        proposal: { ticket: 'API-2', scope: 'review' },
      },
    ]);
    expect((await ask('card_status', { card: 'card-1' })).text).toBe(
      'card-1 waits for the user (proposed 2026-01-01T10:00:00.000Z).',
    );
    expect(await ask('card_status', { card: 'card-9' })).toEqual({
      text: 'No card card-9.',
      isError: true,
    });
    const pending = json((await ask('pending_items', {})).text) as {
      cards: { id: string }[];
    };
    expect(pending.cards.map((c) => c.id)).toContain('card-1');
  });

  it('refuses an agent proposal whose name the agent CLI would not take', async () => {
    const { ask, source } = setup();
    const before = (await source.cards()).length;
    expect(
      await ask('propose_agent', {
        name: 'Code Reviewer',
        description: 'Reviews.',
        prompt: 'Review.',
        reason: 'r',
      }),
    ).toMatchObject({ isError: true });
    expect(await source.cards()).toHaveLength(before);
  });

  it("writes a note on the caller's ticket, and reads it back", async () => {
    const { ask } = setup();
    expect((await ask('add_note', { text: 'The limit is 5 a minute.' }, 'demo-0002')).text).toBe(
      'Noted on API-1.',
    );
    const notes = json((await ask('list_notes', { ticket: 'API-1' })).text) as {
      text: string;
      instanceId: string;
    }[];
    expect(notes).toMatchObject([{ text: 'The limit is 5 a minute.', instanceId: 'demo-0002' }]);
    expect(await ask('add_note', { text: 'x' })).toEqual({
      text: "Give the ticket: this session is not one of Dranops' instances.",
      isError: true,
    });
  });

  it('shows a notification for the session that asked', async () => {
    const { ask, notify } = setup();
    expect((await ask('notify_user', { message: 'Tests pass.' }, 'demo-0001')).text).toBe(
      'Shown to the user.',
    );
    expect(notify).toHaveBeenCalledWith('Tests pass.', { instanceId: 'demo-0001' });
  });
});
