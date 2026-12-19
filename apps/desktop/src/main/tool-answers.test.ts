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
    readResult: (id, instanceId) =>
      id === 'card-7' && instanceId === 'demo-0009' ? 'On app-1, exit code 0:\n$ df -h' : undefined,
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

describe('the workflow tools', () => {
  const step = async (source: ReturnType<typeof setup>['source'], id: string) =>
    (await source.workflows())
      .find((w) => w.instanceId === 'demo-0002')
      ?.steps.find((s) => s.id === id);

  it('records the end of the running step, and tells the agent to stop', async () => {
    const { ask, source } = setup();
    expect(
      await ask('step_report', { outcome: 'done', summary: 'Limit added.' }, 'demo-0002'),
    ).toEqual({
      text: 'Recorded: step implementation is done. Stop here: Dranops runs the next step.',
    });
    expect(await step(source, 'implementation')).toMatchObject({
      state: 'done',
      summary: 'Limit added.',
    });
  });

  it('says when a failed step runs again one model up', async () => {
    const { ask, source } = setup();
    expect(
      await ask('step_report', { outcome: 'failed', summary: 'Tests fail.' }, 'demo-0002'),
    ).toEqual({
      text: 'Recorded: step implementation failed; Dranops runs it again on opus. Stop here.',
    });
    expect(await step(source, 'implementation')).toMatchObject({ state: 'pending', model: 'opus' });
  });

  it('refuses a report from a session that runs no step', async () => {
    const { ask } = setup();
    expect(await ask('step_report', { outcome: 'done', summary: 'x' })).toEqual({
      text: "This session is not one of Dranops' instances: it runs no workflow step.",
      isError: true,
    });
    expect(await ask('step_report', { outcome: 'done', summary: 'x' }, 'demo-0001')).toEqual({
      text: 'This instance follows no workflow.',
      isError: true,
    });
    expect(
      await ask('step_report', { outcome: 'finished', summary: 'x' }, 'demo-0002'),
    ).toMatchObject({
      isError: true,
    });
  });

  it('makes a later step wait for the user, telling the user why', async () => {
    const { ask, source, notify } = setup();
    expect(
      await ask(
        'step_require_human',
        { step: 'review', reason: 'It changes the login.' },
        'demo-0002',
      ),
    ).toEqual({ text: 'Step review now waits for the user at its gate.' });
    expect(await step(source, 'review')).toMatchObject({ mode: 'human', modeBy: 'agent' });
    expect(notify).toHaveBeenCalledWith('Step review will wait for you: It changes the login.', {
      instanceId: 'demo-0002',
    });
  });

  it('fails the running step when its report cannot be read', async () => {
    const { ask, source } = setup();
    expect(await ask('step_report', { summary: 'No outcome.' }, 'demo-0002')).toEqual({
      text: 'Your report could not be read ("outcome" is required.): the step failed, and runs again on opus. Stop here.',
      isError: true,
    });
    expect(await step(source, 'implementation')).toMatchObject({
      state: 'pending',
      model: 'opus',
      feedback: 'The report could not be read: "outcome" is required.',
    });
  });

  it("applies the analysis' safer changes, tells the user, and proposes the others on a card", async () => {
    const { ask, source, notify } = setup();
    // The analysis runs again: the recommendation comes from it.
    await source.updateWorkflow('demo-0002', (w) => ({
      ok: true,
      value: {
        ...w,
        steps: w.steps.map((s) =>
          s.id === 'analysis'
            ? { ...s, state: 'running' }
            : s.id === 'implementation'
              ? { ...s, state: 'pending' }
              : s,
        ),
      },
    }));
    const answer = await ask(
      'workflow_recommend',
      {
        complexity: 'standard',
        reason: 'The limit touches the login.',
        modes: ['review=human: authentication code', 'delivery=auto'],
        models: ['unit-tests=haiku'],
        add: ['security-review'],
      },
      'demo-0002',
    );
    expect(answer.text).toBe(
      [
        'Applied: review becomes human: authentication code; security-review added: The limit touches the login.',
        'Proposed to the user on card card-1: delivery=auto, unit-tests=haiku.',
        'Now report the analysis with step_report.',
      ].join('\n'),
    );
    expect(await step(source, 'review')).toMatchObject({ mode: 'human', modeBy: 'analysis' });
    expect(await step(source, 'security-review')).toMatchObject({ state: 'pending' });
    expect(notify).toHaveBeenCalledWith(
      'The analysis made the workflow safer: review becomes human: authentication code; security-review added: The limit touches the login.',
      { instanceId: 'demo-0002' },
    );
    expect((await source.cards()).find((c) => c.id === 'card-1')).toMatchObject({
      kind: 'workflow',
      state: 'waiting',
      instanceId: 'demo-0002',
      reason: 'The limit touches the login.',
      proposal: { modes: ['delivery=auto'], models: ['unit-tests=haiku'] },
    });
  });

  it('refuses a recommendation outside the analysis', async () => {
    const { ask } = setup();
    expect(
      await ask('workflow_recommend', { reason: 'x', modes: ['review=human'] }, 'demo-0002'),
    ).toEqual({
      text: 'Only the analysis recommends a workflow: the step running is implementation.',
      isError: true,
    });
  });

  it('changes nothing on a step already human', async () => {
    const { ask, notify } = setup();
    expect(await ask('step_require_human', { step: 'delivery', reason: 'x' }, 'demo-0002')).toEqual(
      {
        text: 'Step delivery already waits for the user, or the user chose its mode: nothing changes.',
      },
    );
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('the tools of a master', () => {
  it('list its children with where each stands, and refuse a session that is no master', async () => {
    const { ask } = setup();
    const listed = json((await ask('list_children', {}, 'demo-0007')).text);
    expect(listed).toMatchObject({
      feature: 'Checkout redesign',
      tickets: ['WEB-1', 'WEB-2'],
      status: 'working',
      children: [
        { child: 'WEB-1', instance: 'demo-0001', standing: 'working', project: 'WEB' },
        { child: 'WEB-2', instance: 'demo-0004', standing: 'idle', status: 'sleeping' },
      ],
    });
    expect(await ask('list_children', {}, 'demo-0001')).toEqual({
      text: 'Only a master has children: this session is not one.',
      isError: true,
    });
    expect(await ask('list_children', {})).toMatchObject({ isError: true });
  });

  it("read one child: its workflow's reports and its ticket's notes", async () => {
    const { ask } = setup();
    await ask('add_note', { text: 'The layout test passes.' }, 'demo-0001');
    const detail = json((await ask('child_detail', { child: 'web-1' }, 'demo-0007')).text);
    expect(detail).toMatchObject({
      child: 'WEB-1',
      instance: 'demo-0001',
      status: 'working',
      // With the one the demo already holds on that ticket.
      notes: [
        { text: 'The layout test passes.', ticket: 'WEB-1' },
        { text: 'The button overflows below 360 px: its label has to wrap.', ticket: 'WEB-1' },
      ],
    });
    expect(await ask('child_detail', { child: 'API-1' }, 'demo-0007')).toEqual({
      text: 'API-1 is not a child of this master: its children are WEB-1 and WEB-2.',
      isError: true,
    });
  });

  it('send a note to a child, kept until it reaches its session', async () => {
    const { ask, source } = setup();
    const answer = await ask(
      'send_child_note',
      { child: 'WEB-2', text: 'WEB-1 moved the button styles.' },
      'demo-0007',
    );
    expect(answer.text).toBe(
      'Noted for WEB-2: it reaches its session when the session is not working.',
    );
    expect((await source.notes()).filter((n) => n.id === 'note-1')).toEqual([
      {
        id: 'note-1',
        createdAt: '2026-01-01T10:00:00.000Z',
        text: 'WEB-1 moved the button styles.',
        author: 'agent',
        instanceId: 'demo-0004',
        ticket: 'WEB-2',
        to: 'demo-0004',
        from: 'demo-0007',
      },
    ]);
  });

  it('proposes a service on a card, and lists the services with secrets by name only', async () => {
    const { ask, source } = setup();
    const answer = await ask('propose_service', {
      name: 'Queue',
      command: 'docker compose up queue',
      project: 'API',
      port: '5672',
      health: 'port',
      secret_variables: ['QUEUE_PASSWORD'],
      reason: 'The tests of API-2 need the queue.',
    });
    expect(answer.text).toMatch(/^Proposed as card card-\d+\./);
    const card = (await source.cards()).find((c) => c.kind === 'service');
    expect(card?.proposal).toMatchObject({ name: 'Queue', port: '5672', health: 'port' });
    const listed = json((await ask('list_services', {})).text) as {
      name: string;
      variables: { name: string; value?: string; secret?: boolean }[];
    }[];
    expect(listed.map((s) => s.name)).toEqual([
      'Database tunnel',
      'Web dev server',
      'Docs preview',
    ]);
    expect(listed[2]?.variables).toEqual([{ name: 'API_TOKEN', secret: true }]);
  });

  it('refuses a proposed service whose port is not a number', async () => {
    const { ask } = setup();
    expect(
      await ask('propose_service', { name: 'Queue', command: 'run', port: 'many', reason: 'r' }),
    ).toEqual({ text: 'The port must be a number from 1 to 65535.', isError: true });
  });
});

describe('the tools of a support session', () => {
  it('turns a command for a server of the request into a command card, classed', async () => {
    const { ask, source } = setup();
    const answer = await ask(
      'propose_remote_command',
      {
        server: 'app-1',
        command: ' tail -n 50 /var/log/worker.log ',
        reason: 'Read the worker log.',
      },
      'demo-0009',
    );
    expect(answer.text).toBe(
      'Proposed as card card-1. The user sees the whole command and runs it with a click; its output and exit code come back to you in this session when the user sends them.',
    );
    const card = (await source.cards()).find((c) => c.id === 'card-1');
    expect(card).toMatchObject({
      kind: 'command',
      state: 'waiting',
      instanceId: 'demo-0009',
      reason: 'Read the worker log.',
      proposal: { server: 'app-1', command: 'tail -n 50 /var/log/worker.log', class: 'read' },
    });
    await ask(
      'propose_local_command',
      { command: 'Restart-Service app', reason: 'r' },
      'demo-0009',
    );
    expect((await source.cards()).find((c) => c.id === 'card-2')?.proposal).toEqual({
      command: 'Restart-Service app',
      class: 'write',
    });
  });

  it('refuses a server the request does not name, and an empty command', async () => {
    const { ask } = setup();
    expect(
      await ask(
        'propose_remote_command',
        { server: 'db-9', command: 'df -h', reason: 'r' },
        'demo-0009',
      ),
    ).toEqual({
      text: 'No SSH terminal to db-9: the servers of this request are app-1 and db-1.',
      isError: true,
    });
    expect(await ask('propose_local_command', { command: '  ', reason: 'r' }, 'demo-0009')).toEqual(
      { text: 'Give the whole command.', isError: true },
    );
  });

  it('refuses commands to a session that is no support session', async () => {
    const { ask } = setup();
    expect(await ask('propose_local_command', { command: 'ls', reason: 'r' }, 'demo-0001')).toEqual(
      {
        text: 'Only a support session proposes commands: this session is not one.',
        isError: true,
      },
    );
    expect(await ask('propose_local_command', { command: 'ls', reason: 'r' })).toMatchObject({
      isError: true,
    });
  });

  it('reads what the user sent this session, and nothing else', async () => {
    const { ask } = setup();
    expect(await ask('read_result', { result: 'card-7' }, 'demo-0009')).toEqual({
      text: 'On app-1, exit code 0:\n$ df -h',
    });
    expect(await ask('read_result', { result: 'card-8' }, 'demo-0009')).toEqual({
      text: 'Nothing was sent as card-8: the user has not sent it yet, or Dranops restarted since; ask the user to send it again.',
      isError: true,
    });
    expect(await ask('read_result', { result: 'card-7' }, 'demo-0001')).toMatchObject({
      isError: true,
    });
  });

  it('refuses the tools of development to a support session', async () => {
    const { ask } = setup();
    for (const [name, args] of [
      ['list_projects', {}],
      ['propose_dispatch', { reason: 'r' }],
      ['list_children', {}],
    ] as const) {
      expect(await ask(name, args, 'demo-0009')).toEqual({
        text: 'A support session has the support tools only: propose_remote_command, propose_local_command, card_status, read_result, add_note and list_notes.',
        isError: true,
      });
    }
    await ask('add_note', { text: 'The worker queue was full.' }, 'demo-0009');
    expect((await ask('list_notes', {}, 'demo-0009')).text).toContain('The worker queue was full.');
  });
});
