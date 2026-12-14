import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView, TemplateView, WorkflowView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import {
  addStep,
  cardSteps,
  draftOf,
  moveStep,
  removeStep,
  TemplateEditor,
  updateStep,
  withStepChoice,
  WorkflowChoice,
  WorkflowPanel,
} from './workflow.js';

const en = translator('en');
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];

const TRIVIAL: TemplateView = {
  id: 'shipped-trivial',
  name: 'Trivial fix',
  version: 1,
  shipped: true,
  steps: [
    { id: 'analysis', kind: 'analysis', mode: 'auto', model: 'opus' },
    { id: 'implementation', kind: 'implementation', mode: 'auto', model: 'sonnet' },
    { id: 'review', kind: 'review', mode: 'auto', model: 'opus' },
    { id: 'delivery', kind: 'delivery', mode: 'human', model: 'sonnet' },
  ],
};

describe('the workflow on the card', () => {
  it("shows the template's steps with the user's changes", () => {
    const choice = { ticket: 'API-1', workflow: 'shipped-trivial', modes: ['review=human'] };
    expect(cardSteps(TRIVIAL, { ...choice, stepModels: ['implementation=opus'] })).toEqual([
      { id: 'analysis', kind: 'analysis', mode: 'auto', model: 'opus', changed: false },
      { id: 'implementation', kind: 'implementation', mode: 'auto', model: 'opus', changed: true },
      { id: 'review', kind: 'review', mode: 'human', model: 'opus', changed: true },
      { id: 'delivery', kind: 'delivery', mode: 'human', model: 'sonnet', changed: false },
    ]);
  });

  it('records a change only where it differs from the template, and back', () => {
    const base = { ticket: 'API-1', workflow: 'shipped-trivial' };
    const human = withStepChoice(base, TRIVIAL, 'review', 'mode', 'human');
    expect(human).toEqual({ ...base, modes: ['review=human'] });
    expect(withStepChoice(human, TRIVIAL, 'review', 'mode', 'auto')).toEqual(base);
    const raised = withStepChoice(human, TRIVIAL, 'implementation', 'model', 'opus');
    expect(raised).toEqual({
      ...base,
      modes: ['review=human'],
      stepModels: ['implementation=opus'],
    });
    expect(withStepChoice(raised, TRIVIAL, 'implementation', 'model', 'fable')).toEqual({
      ...base,
      modes: ['review=human'],
      stepModels: ['implementation=fable'],
    });
  });

  it('offers the templates, and the steps once one is chosen', () => {
    const none = renderToStaticMarkup(
      <WorkflowChoice
        templates={[TRIVIAL]}
        models={MODELS}
        choice={{ ticket: 'API-1' }}
        t={en}
        onChange={() => undefined}
        onEditTemplates={() => undefined}
      />,
    );
    expect(none).toContain('None: one session, as before');
    expect(none).toContain('Trivial fix');
    expect(none).not.toContain('Implementation');
    const chosen = renderToStaticMarkup(
      <WorkflowChoice
        templates={[TRIVIAL]}
        models={MODELS}
        choice={{ ticket: 'API-1', workflow: 'shipped-trivial' }}
        t={en}
        onChange={() => undefined}
        onEditTemplates={() => undefined}
      />,
    );
    expect(chosen).toContain('Implementation');
    expect(chosen).toContain('aria-label="Mode of review"');
    expect(chosen).toContain('aria-label="Model of review"');
  });
});

const WORKFLOW: WorkflowView = {
  template: { id: 'shipped-standard', name: 'Standard', version: 1 },
  stage: 'review',
  next: 'wait',
  steps: [
    {
      id: 'analysis',
      kind: 'analysis',
      mode: 'auto',
      state: 'done',
      model: 'opus',
      modeBy: 'template',
      runs: 1,
      summary: 'Small change.',
    },
    {
      id: 'implementation',
      kind: 'implementation',
      mode: 'auto',
      state: 'done',
      model: 'opus',
      modeBy: 'template',
      runs: 2,
    },
    {
      id: 'review',
      kind: 'review',
      mode: 'human',
      state: 'waiting',
      model: 'opus',
      modeBy: 'agent',
      runs: 1,
      summary: 'The limit is per account.',
    },
    {
      id: 'delivery',
      kind: 'delivery',
      mode: 'human',
      state: 'pending',
      model: 'sonnet',
      modeBy: 'template',
      runs: 0,
    },
  ],
};

const instance = (workflow: WorkflowView): InstanceView => ({
  key: 'i-1',
  instanceId: 'i-1',
  sessionId: 's-1',
  environment: 'host',
  status: 'idle',
  workflow,
});

describe('WorkflowPanel', () => {
  const panel = (workflow: WorkflowView, running = false) =>
    renderToStaticMarkup(
      <WorkflowPanel
        instance={instance(workflow)}
        models={MODELS}
        sessionRunning={running}
        t={en}
        actions={{
          run: () => undefined,
          gate: () => undefined,
          mode: () => undefined,
          model: () => undefined,
          skip: () => undefined,
          saveAsTemplate: () => undefined,
          addReview: () => undefined,
        }}
      />,
    );

  it('shows the stage, each step, and the gate of the step waiting', () => {
    const html = panel(WORKFLOW);
    expect(html).toContain('Standard');
    expect(html).toContain('Ticket stage: Review');
    expect(html).toContain('Waits for you');
    expect(html).toContain('An agent asked for your decision');
    expect(html).toContain('The limit is per account.');
    expect(html).toContain('Approve');
    expect(html).toContain('Send back');
    expect(html).toContain('run 2');
    // Nothing to run while a step waits.
    expect(html).not.toContain('Run the next step');
  });

  it('offers to run the next step when one is to run and no session is open', () => {
    const toRun = { ...WORKFLOW, next: 'run' };
    expect(panel(toRun)).toContain('Run the next step');
    expect(panel(toRun, true)).not.toContain('Run the next step');
  });

  it('shows what each step cost', () => {
    const html = panel({
      ...WORKFLOW,
      steps: WORKFLOW.steps.map((s, i) => (i === 0 ? { ...s, costUsd: 0.5 } : s)),
    });
    expect(html).toContain('$0.50');
  });

  it('offers the suggested reviews not followed yet', () => {
    const html = panel({
      ...WORKFLOW,
      suggestions: [
        { review: 'security', reason: 'src/auth/login.ts touches authentication', followed: false },
        { review: 'dead-code', reason: 'an added line logs to the console', followed: true },
      ],
    });
    expect(html.replace(/<[^>]+>/g, '')).toContain(
      'Security review suggested: src/auth/login.ts touches authentication',
    );
    expect(html).toContain('Add this review');
    expect(html).not.toContain('Dead-code review suggested');
  });

  it('says when the workflow is done', () => {
    expect(panel({ ...WORKFLOW, next: 'finished', stage: 'done' })).toContain(
      'The workflow is done.',
    );
  });
});

describe('the template editor', () => {
  it('copies a template into a draft, a shipped one without its id', () => {
    expect(draftOf(TRIVIAL)).toEqual({ name: 'Trivial fix', steps: TRIVIAL.steps });
    const own = { ...TRIVIAL, id: 'tpl-1', shipped: false, description: 'Mine' };
    expect(draftOf(own)).toEqual({
      id: 'tpl-1',
      name: 'Trivial fix',
      description: 'Mine',
      steps: TRIVIAL.steps,
    });
  });

  it('adds a step under a free name, moves, changes and removes it', () => {
    const draft = draftOf(TRIVIAL);
    const added = addStep(draft, 'review');
    expect(added.steps.map((s) => s.id)).toEqual([
      'analysis',
      'implementation',
      'review',
      'delivery',
      'review-2',
    ]);
    expect(added.steps[4]).toEqual({ id: 'review-2', kind: 'review', mode: 'auto' });
    // A manual test is the user's: it starts human.
    expect(addStep(draft, 'manual-test').steps[4]?.mode).toBe('human');
    const moved = moveStep(added, 4, -1);
    expect(moved.steps.map((s) => s.id).slice(3)).toEqual(['review-2', 'delivery']);
    expect(moveStep(moved, 0, -1)).toBe(moved);
    const changed = updateStep(moved, 3, { mode: 'human', model: 'fable' });
    expect(changed.steps[3]).toEqual({
      id: 'review-2',
      kind: 'review',
      mode: 'human',
      model: 'fable',
    });
    expect(removeStep(changed, 3).steps.map((s) => s.id)).toEqual([
      'analysis',
      'implementation',
      'review',
      'delivery',
    ]);
  });

  it('shows the templates and the one being edited, and says a shipped one is copied', () => {
    const html = renderToStaticMarkup(
      <TemplateEditor
        templates={[TRIVIAL]}
        models={MODELS}
        t={en}
        onSave={() => Promise.resolve({ ok: true, id: 'tpl-1' })}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('Workflow templates');
    expect(html).toContain('Trivial fix');
    expect(html).toContain('Shipped with Dranops: saving makes a copy of your own.');
    expect(html).toContain('Add a step');
  });
});
