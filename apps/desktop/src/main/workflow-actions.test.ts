import { SHIPPED_TEMPLATES } from '@dranops/agent-claude';
import { describe, expect, it } from 'vitest';

import type { InstanceView, TemplateDraft } from '../shared/contract.js';
import { demoSource } from './demo-source.js';
import {
  addSuggestedReview,
  approveWorkflowCard,
  decideStep,
  saveAsTemplate,
  saveTemplate,
  setStepMode,
  setStepModel,
  skipWorkflowStep,
  templateViews,
  withWorkflows,
  workflowView,
  withTicketStages,
  type WorkflowActionContext,
} from './workflow-actions.js';

function setup() {
  const source = demoSource(() => Date.parse('2026-01-01T10:00:00Z'));
  let n = 0;
  const ctx: WorkflowActionContext = {
    source,
    now: () => '2026-01-01T10:00:00.000Z',
    newId: (prefix) => `${prefix}-${String(++n)}`,
  };
  const workflow = async () => (await source.workflows()).find((w) => w.instanceId === 'demo-0002');
  const step = async (id: string) => (await workflow())?.steps.find((s) => s.id === id);
  return { source, ctx, workflow, step };
}

describe('workflowView', () => {
  it("shows each step, the ticket's stage and what comes next", async () => {
    const { workflow } = setup();
    const found = await workflow();
    if (!found) throw new Error('no demo workflow');
    expect(workflowView(found)).toMatchObject({
      template: { id: 'shipped-standard', name: 'Standard', version: 1 },
      stage: 'execution',
      next: 'wait',
      steps: [
        {
          id: 'analysis',
          kind: 'analysis',
          mode: 'auto',
          state: 'done',
          model: 'opus',
          costUsd: 0.42,
        },
        { id: 'plan', kind: 'plan', mode: 'human', state: 'done', model: 'opus' },
        { id: 'implementation', mode: 'auto', state: 'running', model: 'sonnet', runs: 1 },
        { id: 'unit-tests', state: 'pending', runs: 0 },
        { id: 'review', state: 'pending' },
        { id: 'delivery', mode: 'human', state: 'pending' },
      ],
    });
  });
});

describe('withTicketStages', () => {
  it("gives a ticket the stage of its latest instance's workflow", () => {
    const view = (key: string, stage: string): InstanceView =>
      ({
        key,
        sessionId: key,
        ticketId: 'API-1',
        environment: 'host',
        status: { kind: 'idle' },
        workflow: { stage, next: 'run', steps: [] },
      }) as unknown as InstanceView;
    const tickets = [
      {
        id: 'API-1',
        title: 'x',
        state: 'open',
        projectKeys: [],
        source: 'local',
        labels: [],
        assignees: [],
      },
      {
        id: 'API-2',
        title: 'y',
        state: 'open',
        projectKeys: [],
        source: 'local',
        labels: [],
        assignees: [],
      },
    ] as const;
    expect(
      withTicketStages(tickets, [view('a', 'done'), view('b', 'review')]).map((t) => t.stage),
    ).toEqual(['review', undefined]);
  });
});

describe('withWorkflows', () => {
  const idle: InstanceView = {
    key: 'demo-0002',
    instanceId: 'demo-0002',
    sessionId: 's',
    environment: 'host',
    status: 'idle',
    since: '2026-01-01T08:00:00.000Z',
  };

  it('shows an instance whose step waits as needing the user, since the gate opened', async () => {
    const { ctx, source } = setup();
    await setStepMode(ctx, 'demo-0002', 'unit-tests', 'human');
    await source.updateWorkflow('demo-0002', (w) => ({
      ok: true,
      value: {
        ...w,
        steps: w.steps.map((s) =>
          s.id === 'implementation'
            ? { ...s, state: 'done' }
            : s.id === 'unit-tests'
              ? { ...s, state: 'waiting' }
              : s,
        ),
        events: [
          ...w.events,
          {
            at: '2026-01-01T09:30:00.000Z',
            by: 'engine',
            stepId: 'unit-tests',
            kind: 'gate',
            value: 'open',
          },
        ],
      },
    }));
    const [shown] = withWorkflows([idle], await source.workflows());
    expect(shown).toMatchObject({
      status: 'needs-you:question',
      since: '2026-01-01T09:30:00.000Z',
    });
    // A question of the agent itself stays as it is.
    const asking = { ...idle, status: 'needs-you:permission' as const };
    expect(withWorkflows([asking], await source.workflows())[0]?.status).toBe(
      'needs-you:permission',
    );
  });

  it('leaves an instance whose workflow does not wait as it is', async () => {
    const { source } = setup();
    expect(withWorkflows([idle], await source.workflows())[0]).toMatchObject({ status: 'idle' });
  });
});

describe('templateViews', () => {
  it('lists the shipped templates first, marked, then the user’s', () => {
    const [trivial] = SHIPPED_TEMPLATES;
    if (!trivial) throw new Error('no shipped template');
    const own = { ...trivial, id: 'tpl-1', name: 'Mine', version: 2 };
    const views = templateViews([own]);
    expect(views.map((v) => [v.id, v.shipped])).toEqual([
      ['shipped-trivial', true],
      ['shipped-standard', true],
      ['shipped-critical', true],
      ['tpl-1', false],
    ]);
    expect(views[3]).toMatchObject({ name: 'Mine', version: 2 });
    expect(views[3]?.steps[0]).toEqual({
      id: 'analysis',
      kind: 'analysis',
      mode: 'auto',
      model: 'opus',
    });
  });
});

describe('the user’s changes to a workflow', () => {
  it('changes a mode and a model as the user’s choice', async () => {
    const { ctx, step } = setup();
    expect(await setStepMode(ctx, 'demo-0002', 'review', 'human')).toEqual({ ok: true });
    expect(await step('review')).toMatchObject({ mode: 'human', modeBy: 'user' });
    expect(await setStepModel(ctx, 'demo-0002', 'unit-tests', 'haiku')).toEqual({ ok: true });
    expect(await step('unit-tests')).toMatchObject({ model: 'haiku', modelBy: 'user' });
  });

  it('says why the engine refuses', async () => {
    const { ctx } = setup();
    expect(await setStepModel(ctx, 'demo-0002', 'review', 'huge')).toEqual({
      ok: false,
      error: {
        key: 'error.workflow',
        params: { reason: 'Unknown model huge: one of haiku, sonnet, opus, fable.' },
      },
    });
    expect(await skipWorkflowStep(ctx, 'demo-0002', 'implementation')).toMatchObject({
      ok: false,
      error: { params: { reason: 'The step implementation is running: wait for its end.' } },
    });
    expect(await setStepMode(ctx, 'demo-0001', 'review', 'human')).toMatchObject({
      ok: false,
      error: { params: { reason: 'This instance follows no workflow.' } },
    });
  });

  it('skips a step not started', async () => {
    const { ctx, step } = setup();
    expect(await skipWorkflowStep(ctx, 'demo-0002', 'unit-tests')).toEqual({ ok: true });
    expect(await step('unit-tests')).toMatchObject({ state: 'skipped' });
  });
});

describe('decideStep', () => {
  it('approves a waiting step, and says whether a step runs next', async () => {
    const { ctx, source, step } = setup();
    await source.updateWorkflow('demo-0002', (w) => ({
      ok: true,
      value: {
        ...w,
        steps: w.steps.map((s) =>
          s.id === 'implementation'
            ? { ...s, state: 'done' }
            : s.id === 'unit-tests'
              ? { ...s, state: 'done', runs: 1 }
              : s.id === 'review'
                ? { ...s, mode: 'human', state: 'waiting', runs: 1 }
                : s,
        ),
      },
    }));
    // The delivery's gate opens next: the runner opens it, as it ends the job or runs a step.
    expect(await decideStep(ctx, 'demo-0002', 'review', 'approve')).toEqual({
      ok: true,
      runNext: true,
    });
    expect(await step('review')).toMatchObject({ state: 'done' });
  });

  it('sends the step back with the comment, and it runs next', async () => {
    const { ctx, source, step } = setup();
    await source.updateWorkflow('demo-0002', (w) => ({
      ok: true,
      value: {
        ...w,
        steps: w.steps.map((s) =>
          s.id === 'implementation'
            ? { ...s, state: 'done' }
            : s.id === 'unit-tests'
              ? { ...s, state: 'skipped' }
              : s.id === 'review'
                ? { ...s, mode: 'human', state: 'waiting', runs: 1 }
                : s,
        ),
      },
    }));
    expect(
      await decideStep(ctx, 'demo-0002', 'review', 'rework', 'Limit per address too.'),
    ).toEqual({ ok: true, runNext: true });
    // The gate is on the step's own work: the review runs again with the comment.
    expect(await step('review')).toMatchObject({
      state: 'pending',
      feedback: 'Limit per address too.',
    });
  });

  it('needs a comment to send work back', async () => {
    const { ctx } = setup();
    expect(await decideStep(ctx, 'demo-0002', 'plan', 'rework')).toMatchObject({
      ok: false,
      error: { key: 'error.workflow' },
    });
  });
});

describe('a card of the analysis', () => {
  it('applies its changes as the user’s once approved', async () => {
    const { ctx, source, step } = setup();
    await source.addCard({
      id: 'card-9',
      kind: 'workflow',
      state: 'waiting',
      createdAt: '2026-01-01T09:00:00.000Z',
      instanceId: 'demo-0002',
      reason: 'Trivial.',
      proposal: {
        modes: ['delivery=auto: a typo'],
        models: ['review=sonnet'],
        skip: ['unit-tests'],
      },
    });
    expect(await approveWorkflowCard(ctx, 'card-9')).toEqual({ ok: true });
    expect(await step('delivery')).toMatchObject({ mode: 'auto', modeBy: 'user' });
    expect(await step('review')).toMatchObject({ model: 'sonnet', modelBy: 'user' });
    expect(await step('unit-tests')).toMatchObject({ state: 'skipped' });
    expect((await source.cards()).find((c) => c.id === 'card-9')).toMatchObject({
      state: 'approved',
      outcome: 'Applied to the workflow.',
    });
  });

  it('says why a change no longer applies, and leaves the card waiting', async () => {
    const { ctx, source } = setup();
    await source.addCard({
      id: 'card-9',
      kind: 'workflow',
      state: 'waiting',
      createdAt: '2026-01-01T09:00:00.000Z',
      instanceId: 'demo-0002',
      reason: 'x',
      proposal: { skip: ['implementation'] },
    });
    expect(await approveWorkflowCard(ctx, 'card-9')).toMatchObject({
      ok: false,
      error: { params: { reason: 'The step implementation is running: wait for its end.' } },
    });
    expect((await source.cards()).find((c) => c.id === 'card-9')?.state).toBe('waiting');
  });
});

describe('templates', () => {
  const draft: TemplateDraft = {
    name: 'Docs only',
    steps: [
      { id: 'implementation', kind: 'implementation', mode: 'auto' },
      { id: 'review', kind: 'review', mode: 'human', model: 'fable' },
    ],
  };

  it('saves a new template, its steps given the permissions of their kind', async () => {
    const { ctx, source } = setup();
    expect(await saveTemplate(ctx, draft)).toEqual({ ok: true, id: 'tpl-1' });
    const [saved] = await source.templates();
    expect(saved).toMatchObject({ id: 'tpl-1', name: 'Docs only', version: 1 });
    expect(saved?.steps[0]).toMatchObject({
      kind: 'implementation',
      model: 'sonnet',
      permissions: { access: 'edit' },
    });
    expect(saved?.steps[1]).toMatchObject({ model: 'fable', permissions: { access: 'read' } });
  });

  it('raises the version of a template edited, and leaves running workflows as they were', async () => {
    const { ctx, source, workflow } = setup();
    await saveTemplate(ctx, draft);
    expect(await saveTemplate(ctx, { ...draft, id: 'tpl-1', name: 'Docs' })).toEqual({
      ok: true,
      id: 'tpl-1',
    });
    expect(await source.templates()).toMatchObject([{ id: 'tpl-1', name: 'Docs', version: 2 }]);
    expect((await workflow())?.template).toEqual({
      id: 'shipped-standard',
      name: 'Standard',
      version: 1,
    });
  });

  it('saves an edited shipped template as a new one', async () => {
    const { ctx, source } = setup();
    expect(await saveTemplate(ctx, { ...draft, id: 'shipped-trivial' })).toEqual({
      ok: true,
      id: 'tpl-1',
    });
    expect((await source.templates()).map((t) => t.id)).toEqual(['tpl-1']);
  });

  it('refuses a template the engine could not run, and anything the window should not send', async () => {
    const { ctx } = setup();
    expect(await saveTemplate(ctx, { ...draft, steps: [] })).toEqual({
      ok: false,
      error: { key: 'error.workflow', params: { reason: 'A workflow needs at least one step.' } },
    });
    expect(
      await saveTemplate(ctx, {
        name: 'X',
        steps: [{ id: 'a', kind: 'deploy', mode: 'auto' }],
      }),
    ).toMatchObject({ ok: false, error: { key: 'error.gone' } });
  });

  it("saves an instance's workflow as a template", async () => {
    const { ctx, source } = setup();
    expect(await saveAsTemplate(ctx, 'demo-0002', 'API flow')).toEqual({ ok: true, id: 'tpl-1' });
    const [saved] = await source.templates();
    expect(saved?.name).toBe('API flow');
    expect(saved?.steps.map((s) => [s.id, s.mode])).toEqual([
      ['analysis', 'auto'],
      ['plan', 'human'],
      ['implementation', 'auto'],
      ['unit-tests', 'auto'],
      ['review', 'auto'],
      ['delivery', 'human'],
    ]);
    expect(saved?.steps[0]).not.toHaveProperty('state');
  });
});

describe('a suggested review', () => {
  it('adds the review before the delivery, as the user’s, and marks it followed', async () => {
    const { ctx, source, workflow } = setup();
    await source.updateWorkflow('demo-0002', (w) => ({
      ok: true,
      value: {
        ...w,
        suggestions: [
          {
            review: 'security',
            reason: 'src/auth/login.ts touches authentication',
            followed: false,
          },
        ],
      },
    }));
    expect(await addSuggestedReview(ctx, 'demo-0002', 'security', 'en')).toEqual({ ok: true });
    const after = await workflow();
    expect(after?.steps.map((s) => s.id).slice(-2)).toEqual(['security-review', 'delivery']);
    expect(after?.suggestions?.[0]?.followed).toBe(true);
    expect(after?.steps.find((s) => s.id === 'security-review')).toMatchObject({
      modeBy: 'user',
      permissions: { access: 'read' },
    });
  });
});
