import { describe, expect, it } from 'vitest';

import type { StepKind, TemplateStep, Workflow, WorkflowTemplate } from '../domain/workflow.js';
import { applyTemplate, changeMode, changeModel, reportStep, startStep } from './workflow.js';
import {
  applyProposals,
  parseRecommendation,
  recommendWorkflow,
  type RecommendContext,
} from './workflow-recommend.js';

const NOW = '2026-12-14T10:00:00.000Z';
const MODELS = ['small', 'medium', 'large'] as const;

const step = (id: string, kind: StepKind, mode: TemplateStep['mode'], model: string) => ({
  id,
  kind,
  mode,
  model,
  permissions: { access: kind === 'implementation' ? 'edit' : 'read' } as const,
});

const TEMPLATE: WorkflowTemplate = {
  id: 'tpl-standard',
  name: 'Standard',
  version: 1,
  steps: [
    step('analysis', 'analysis', 'auto', 'large'),
    step('implementation', 'implementation', 'auto', 'medium'),
    step('unit-tests', 'unit-tests', 'auto', 'medium'),
    step('review', 'review', 'auto', 'large'),
    step('delivery', 'delivery', 'human', 'medium'),
  ],
};

const CTX: RecommendContext = {
  models: MODELS,
  newStep: (kind) => step(kind, kind, 'auto', 'large'),
  now: NOW,
};

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** The standard workflow with its analysis running, as when the analysis reports. */
function analysing(): Workflow {
  const workflow = unwrap(
    applyTemplate(TEMPLATE, { instanceId: 'inst-1', scope: 'full', agents: [] }),
  );
  return unwrap(startStep(workflow, 'analysis', NOW));
}

const stepOf = (workflow: Workflow, id: string) => workflow.steps.find((s) => s.id === id);

describe('parseRecommendation', () => {
  it('reads each step and value, with its own reason or none', () => {
    expect(
      unwrap(
        parseRecommendation({
          complexity: 'critical',
          reason: 'It changes the login.',
          modes: ['review=human: authentication code', 'unit-tests=auto'],
          models: ['implementation=large'],
          skip: ['unit-tests: covered by the review'],
          add: ['security-review'],
        }),
      ),
    ).toEqual({
      complexity: 'critical',
      reason: 'It changes the login.',
      modes: [
        { step: 'review', value: 'human', reason: 'authentication code' },
        { step: 'unit-tests', value: 'auto' },
      ],
      models: [{ step: 'implementation', value: 'large' }],
      skip: [{ step: 'unit-tests', reason: 'covered by the review' }],
      add: ['security-review'],
    });
  });

  it('refuses what it cannot read, saying how to write it', () => {
    expect(parseRecommendation({ reason: 'x', modes: ['review'] })).toEqual({
      ok: false,
      error: '"review" is not a step and a mode, such as review=human.',
    });
    expect(parseRecommendation({ reason: 'x', modes: ['review=sometimes'] })).toEqual({
      ok: false,
      error: '"review=sometimes" is not a step and a mode, such as review=human.',
    });
    expect(parseRecommendation({ reason: 'x', models: ['=large'] })).toEqual({
      ok: false,
      error: '"=large" is not a step and a model, such as implementation=opus.',
    });
    expect(parseRecommendation({ reason: 'x', add: ['deploy'] })).toEqual({
      ok: false,
      error:
        'Only a check can be added: review, security-review, unit-tests or manual-test, not deploy.',
    });
  });
});

describe('recommendWorkflow', () => {
  it('applies a safer change at once and proposes a more automatic one', () => {
    const workflow = unwrap(
      changeMode(analysing(), 'delivery', 'human', { by: 'user' }, NOW),
    ).workflow;
    const result = unwrap(
      recommendWorkflow(
        workflow,
        unwrap(
          parseRecommendation({
            reason: 'Small change.',
            modes: ['review=human: it changes the login', 'delivery=auto'],
          }),
        ),
        CTX,
      ),
    );
    expect(stepOf(result.workflow, 'review')).toMatchObject({ mode: 'human', modeBy: 'analysis' });
    // The user chose the delivery's mode: nothing the analysis says changes it.
    expect(stepOf(result.workflow, 'delivery')).toMatchObject({ mode: 'human', modeBy: 'user' });
    expect(result.applied).toEqual(['review becomes human: it changes the login']);
    expect(result.proposed).toEqual({});
  });

  it('proposes making a step automatic when the user did not choose it', () => {
    const result = unwrap(
      recommendWorkflow(
        analysing(),
        unwrap(parseRecommendation({ reason: 'Trivial.', modes: ['delivery=auto: a typo'] })),
        CTX,
      ),
    );
    expect(stepOf(result.workflow, 'delivery')?.mode).toBe('human');
    expect(result.applied).toEqual([]);
    expect(result.proposed).toEqual({ modes: ['delivery=auto: a typo'] });
  });

  it('raises a model at once and proposes a cheaper one', () => {
    const result = unwrap(
      recommendWorkflow(
        analysing(),
        unwrap(
          parseRecommendation({
            reason: 'Concurrency.',
            models: ['implementation=large: shared state', 'review=small'],
          }),
        ),
        CTX,
      ),
    );
    expect(stepOf(result.workflow, 'implementation')).toMatchObject({
      model: 'large',
      modelBy: 'analysis',
    });
    expect(stepOf(result.workflow, 'review')?.model).toBe('large');
    expect(result.applied).toEqual(['implementation runs on large: shared state']);
    expect(result.proposed).toEqual({ models: ['review=small'] });
  });

  it("keeps the user's model, even for a more capable one", () => {
    const workflow = unwrap(
      changeModel(analysing(), 'implementation', 'small', { by: 'user' }, MODELS, NOW),
    ).workflow;
    const result = unwrap(
      recommendWorkflow(
        workflow,
        unwrap(parseRecommendation({ reason: 'x', models: ['implementation=large'] })),
        CTX,
      ),
    );
    expect(stepOf(result.workflow, 'implementation')).toMatchObject({ model: 'small' });
    expect(result.applied).toEqual([]);
  });

  it('adds a check before the delivery at once, and proposes skipping a step', () => {
    const result = unwrap(
      recommendWorkflow(
        analysing(),
        unwrap(
          parseRecommendation({
            reason: 'It touches the session tokens.',
            add: ['security-review'],
            skip: ['unit-tests: no code path changes'],
          }),
        ),
        CTX,
      ),
    );
    expect(result.workflow.steps.map((s) => s.id)).toEqual([
      'analysis',
      'implementation',
      'unit-tests',
      'review',
      'security-review',
      'delivery',
    ]);
    expect(stepOf(result.workflow, 'security-review')).toMatchObject({
      state: 'pending',
      modeBy: 'analysis',
      runs: 0,
    });
    expect(result.applied).toEqual(['security-review added: It touches the session tokens.']);
    expect(result.proposed).toEqual({ skip: ['unit-tests: no code path changes'] });
    // Added twice, it is there once.
    const again = unwrap(
      recommendWorkflow(
        result.workflow,
        unwrap(parseRecommendation({ reason: 'x', add: ['security-review'] })),
        CTX,
      ),
    );
    expect(again.workflow.steps.filter((s) => s.kind === 'security-review')).toHaveLength(1);
  });

  it('refuses an unknown step or model, changing nothing', () => {
    const workflow = analysing();
    expect(
      recommendWorkflow(
        workflow,
        unwrap(parseRecommendation({ reason: 'x', models: ['implementation=huge'] })),
        CTX,
      ),
    ).toEqual({ ok: false, error: 'Unknown model huge: one of small, medium, large.' });
    expect(
      recommendWorkflow(
        workflow,
        unwrap(parseRecommendation({ reason: 'x', modes: ['deploy=human'] })),
        CTX,
      ),
    ).toEqual({ ok: false, error: 'No step deploy in this workflow.' });
  });

  it('leaves a step already done alone', () => {
    const done = unwrap(
      reportStep(analysing(), 'analysis', { outcome: 'done', summary: 'ok' }, MODELS, NOW),
    );
    const result = unwrap(
      recommendWorkflow(
        done,
        unwrap(parseRecommendation({ reason: 'x', modes: ['analysis=human'] })),
        CTX,
      ),
    );
    expect(result.applied).toEqual([]);
    expect(result.proposed).toEqual({});
  });
});

describe('applyProposals', () => {
  it("applies an approved card's changes as the user's", () => {
    const workflow = analysing();
    const result = unwrap(
      applyProposals(
        workflow,
        { modes: ['delivery=auto: a typo'], models: ['review=small'], skip: ['unit-tests'] },
        { models: MODELS, now: NOW },
      ),
    );
    expect(stepOf(result, 'delivery')).toMatchObject({ mode: 'auto', modeBy: 'user' });
    expect(stepOf(result, 'review')).toMatchObject({ model: 'small', modelBy: 'user' });
    expect(stepOf(result, 'unit-tests')?.state).toBe('skipped');
  });
});
