import { describe, expect, it } from 'vitest';

import type { TemplateStep, Workflow, WorkflowTemplate } from '../domain/workflow.js';
import {
  addPermissionRequests,
  addStepCost,
  stepCost,
  workflowCost,
  applyTemplate,
  changeMode,
  changeModel,
  decideGate,
  humanEditing,
  interruptStep,
  nextAction,
  openGate,
  reportStep,
  skipStep,
  startStep,
  ticketStage,
  MAX_RUNS,
} from './workflow.js';

const NOW = '2026-12-14T10:00:00.000Z';
const MODELS = ['small', 'medium', 'large'] as const;
const READ = { access: 'read' } as const;
const EDIT = { access: 'edit' } as const;

const step = (
  id: string,
  kind: TemplateStep['kind'],
  mode: TemplateStep['mode'],
  extra: Partial<TemplateStep> = {},
): TemplateStep => ({
  id,
  kind,
  mode,
  permissions: kind === 'implementation' || kind === 'unit-tests' ? EDIT : READ,
  model: kind === 'implementation' || kind === 'unit-tests' ? 'small' : 'large',
  ...extra,
});

const TEMPLATE: WorkflowTemplate = {
  id: 'tpl-standard',
  name: 'Standard',
  version: 3,
  steps: [
    step('analysis', 'analysis', 'auto'),
    step('plan', 'plan', 'human'),
    step('implementation', 'implementation', 'auto'),
    step('review', 'review', 'auto'),
    step('delivery', 'delivery', 'human'),
  ],
};

function applied(
  template = TEMPLATE,
  scope: Parameters<typeof applyTemplate>[1]['scope'] = 'full',
): Workflow {
  const result = applyTemplate(template, { instanceId: 'inst-1', scope, agents: [] });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const state = (wf: Workflow, id: string) => wf.steps.find((s) => s.id === id);

/** Runs the steps the engine asks for, reporting each done, until it asks something else. */
function runAuto(wf: Workflow): Workflow {
  let current = wf;
  for (let i = 0; i < 20; i += 1) {
    const action = nextAction(current);
    if (action.kind === 'run') {
      current = unwrap(startStep(current, action.step.id, NOW));
      current = unwrap(
        reportStep(current, action.step.id, { outcome: 'done', summary: 'ok' }, MODELS, NOW),
      );
    } else if (action.kind === 'gate' && action.step.state === 'pending') {
      current = unwrap(openGate(current, action.step.id, NOW));
    } else {
      return current;
    }
  }
  return current;
}

describe('applying a template', () => {
  it('copies it: later edits of the template leave the workflow as it was', () => {
    const steps = [...TEMPLATE.steps];
    const template = { ...TEMPLATE, steps };
    const wf = applied(template);
    steps[0] = step('analysis', 'analysis', 'human');
    expect(state(wf, 'analysis')).toMatchObject({
      mode: 'auto',
      state: 'pending',
      modeBy: 'template',
      runs: 0,
    });
    expect(wf.template).toEqual({ id: 'tpl-standard', name: 'Standard', version: 3 });
  });

  it('skips the steps outside the scope', () => {
    const wf = applied(TEMPLATE, 'review');
    expect(wf.steps.map((s) => [s.id, s.state])).toEqual([
      ['analysis', 'skipped'],
      ['plan', 'skipped'],
      ['implementation', 'skipped'],
      ['review', 'pending'],
      ['delivery', 'skipped'],
    ]);
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'review' } });
  });

  it('refuses a step that runs as an agent nobody defined', () => {
    const template = {
      ...TEMPLATE,
      steps: [step('review', 'review', 'auto', { agent: 'api-reviewer' })],
    };
    expect(applyTemplate(template, { instanceId: 'i', scope: 'full', agents: [] })).toEqual({
      ok: false,
      error: 'The step review runs as the agent api-reviewer, which is not defined.',
    });
    expect(
      applyTemplate(template, { instanceId: 'i', scope: 'full', agents: ['api-reviewer'] }).ok,
    ).toBe(true);
  });
});

describe('the scope of a job', () => {
  it('stays with the workflow when it is a part of it', () => {
    expect(applied(TEMPLATE, 'review').scope).toBe('review');
    expect(applied(TEMPLATE, 'full').scope).toBeUndefined();
  });
});

describe('the engine', () => {
  it('runs automatic steps without a click and stops at a human gate', () => {
    const wf = runAuto(applied());
    expect(state(wf, 'analysis')?.state).toBe('done');
    // A human plan runs, then waits for the user's approval.
    expect(state(wf, 'plan')?.state).toBe('waiting');
    expect(nextAction(wf)).toMatchObject({ kind: 'wait', step: { id: 'plan' } });
  });

  it('opens the delivery gate before delivering, and delivers once approved', () => {
    let wf = runAuto(applied());
    wf = unwrap(decideGate(wf, 'plan', { decision: 'approve' }, NOW));
    wf = runAuto(wf);
    expect(state(wf, 'delivery')?.state).toBe('waiting');
    expect(state(wf, 'delivery')?.runs).toBe(0);
    wf = unwrap(decideGate(wf, 'delivery', { decision: 'approve' }, NOW));
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'delivery' } });
    wf = runAuto(wf);
    expect(nextAction(wf)).toEqual({ kind: 'finished' });
    expect(ticketStage(wf)).toBe('done');
  });

  it('delivers without a card when delivery is automatic', () => {
    let wf = applied();
    wf = unwrap(changeMode(wf, 'plan', 'auto', { by: 'user' }, NOW)).workflow;
    wf = unwrap(changeMode(wf, 'delivery', 'auto', { by: 'user' }, NOW)).workflow;
    wf = runAuto(wf);
    expect(nextAction(wf)).toEqual({ kind: 'finished' });
    expect(wf.events.filter((e) => e.kind === 'gate')).toEqual([]);
  });

  it('sends a step back with the comment of a rework, until the cap', () => {
    let wf = runAuto(applied());
    wf = unwrap(
      decideGate(wf, 'plan', { decision: 'rework', comment: 'Split the migration.' }, NOW),
    );
    expect(state(wf, 'plan')).toMatchObject({ state: 'pending', feedback: 'Split the migration.' });
    for (let run = 2; run <= MAX_RUNS; run += 1) {
      wf = runAuto(wf);
      expect(state(wf, 'plan')?.runs).toBe(run);
      if (run < MAX_RUNS)
        wf = unwrap(decideGate(wf, 'plan', { decision: 'rework', comment: 'Again.' }, NOW));
    }
    expect(decideGate(wf, 'plan', { decision: 'rework', comment: 'Again.' }, NOW)).toEqual({
      ok: false,
      error: `The step plan ran ${String(MAX_RUNS)} times already: approve it, skip it, or change it by hand.`,
    });
  });

  it('wants a comment to rework', () => {
    const wf = runAuto(applied());
    expect(decideGate(wf, 'plan', { decision: 'rework' }, NOW)).toEqual({
      ok: false,
      error: 'Say what to change: a rework needs a comment.',
    });
  });

  it('opens a gate only for a human step', () => {
    const wf = applied();
    expect(openGate(wf, 'analysis', NOW)).toEqual({
      ok: false,
      error: 'The step analysis is automatic: it has no gate.',
    });
  });

  it('runs a failed step again one model up, and says so', () => {
    let wf = applied(TEMPLATE, 'implement');
    wf = unwrap(startStep(wf, 'implementation', NOW));
    wf = unwrap(
      reportStep(wf, 'implementation', { outcome: 'failed', summary: 'Tests fail.' }, MODELS, NOW),
    );
    expect(state(wf, 'implementation')).toMatchObject({
      state: 'pending',
      model: 'medium',
      modelBy: 'engine',
      feedback: 'Tests fail.',
    });
    expect(wf.events.at(-1)).toMatchObject({
      kind: 'model',
      by: 'engine',
      stepId: 'implementation',
      value: 'medium',
    });
  });

  it('fails the step as before on the most capable model', () => {
    let wf = applied(TEMPLATE, 'review');
    wf = unwrap(startStep(wf, 'review', NOW));
    wf = unwrap(
      reportStep(
        wf,
        'review',
        { outcome: 'failed', summary: 'Cannot read the diff.' },
        MODELS,
        NOW,
      ),
    );
    expect(state(wf, 'review')?.state).toBe('failed');
    expect(nextAction(wf)).toMatchObject({
      kind: 'stopped',
      step: { id: 'review' },
      reason: 'Cannot read the diff.',
    });
  });

  it('stops a blocked step for the user, without a more capable model', () => {
    let wf = applied(TEMPLATE, 'review');
    wf = unwrap(startStep(wf, 'review', NOW));
    wf = unwrap(
      reportStep(
        wf,
        'review',
        { outcome: 'blocked', summary: 'The repository has no remote.' },
        MODELS,
        NOW,
      ),
    );
    expect(state(wf, 'review')).toMatchObject({
      state: 'failed',
      model: 'large',
      modelBy: 'template',
    });
    expect(nextAction(wf)).toMatchObject({
      kind: 'stopped',
      reason: 'The repository has no remote.',
    });
  });

  it('runs a failed step again once the user changes its model or its mode', () => {
    const failed = () => {
      let wf = applied(TEMPLATE, 'review');
      wf = unwrap(startStep(wf, 'review', NOW));
      return unwrap(
        reportStep(wf, 'review', { outcome: 'blocked', summary: 'No remote.' }, MODELS, NOW),
      );
    };
    const byModel = unwrap(
      changeModel(failed(), 'review', 'large', { by: 'user' }, MODELS, NOW),
    ).workflow;
    expect(state(byModel, 'review')).toMatchObject({ state: 'pending', feedback: 'No remote.' });
    expect(nextAction(byModel)).toMatchObject({ kind: 'run', step: { id: 'review' } });
    const byMode = unwrap(changeMode(failed(), 'review', 'human', { by: 'user' }, NOW)).workflow;
    expect(state(byMode, 'review')?.state).toBe('pending');
    // The analysis does not bring a failed step back.
    const byAnalysis = unwrap(
      changeModel(failed(), 'review', 'medium', { by: 'analysis' }, MODELS, NOW),
    ).workflow;
    expect(state(byAnalysis, 'review')?.state).toBe('failed');
  });

  it('fails the step once it ran as many times as the cap allows', () => {
    let wf = applied(TEMPLATE, 'implement');
    const models = ['small', 'medium', 'large', 'larger', 'largest'];
    for (let run = 1; run <= MAX_RUNS; run += 1) {
      wf = unwrap(startStep(wf, 'implementation', NOW));
      wf = unwrap(
        reportStep(wf, 'implementation', { outcome: 'failed', summary: 'No.' }, models, NOW),
      );
    }
    expect(state(wf, 'implementation')).toMatchObject({ state: 'failed', runs: MAX_RUNS });
  });

  it('sends the implementation back when a review asks for rework, one model up', () => {
    let wf = applied();
    wf = unwrap(changeMode(wf, 'plan', 'auto', { by: 'user' }, NOW)).workflow;
    for (const id of ['analysis', 'plan', 'implementation']) {
      wf = unwrap(startStep(wf, id, NOW));
      wf = unwrap(reportStep(wf, id, { outcome: 'done', summary: 'ok' }, MODELS, NOW));
    }
    wf = unwrap(startStep(wf, 'review', NOW));
    wf = unwrap(
      reportStep(
        wf,
        'review',
        { outcome: 'rework', summary: 'The limit is not tested.' },
        MODELS,
        NOW,
      ),
    );
    expect(state(wf, 'implementation')).toMatchObject({
      state: 'pending',
      model: 'medium',
      feedback: 'The limit is not tested.',
    });
    expect(state(wf, 'review')?.state).toBe('pending');
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'implementation' } });
  });

  it('refuses a rework from a step that is not a review', () => {
    let wf = applied(TEMPLATE, 'implement');
    wf = unwrap(startStep(wf, 'implementation', NOW));
    expect(
      reportStep(wf, 'implementation', { outcome: 'rework', summary: 'x' }, MODELS, NOW),
    ).toEqual({
      ok: false,
      error: 'Only a review can send work back: report done or failed.',
    });
  });

  it('refuses a report for a step that is not running', () => {
    const wf = applied();
    expect(reportStep(wf, 'plan', { outcome: 'done', summary: 'x' }, MODELS, NOW)).toEqual({
      ok: false,
      error: 'The step plan is not running.',
    });
  });

  it('passes over skipped steps, and lets the user skip one', () => {
    let wf = unwrap(skipStep(applied(), 'analysis', NOW));
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'plan' } });
    wf = unwrap(startStep(wf, 'plan', NOW));
    expect(skipStep(wf, 'plan', NOW)).toEqual({
      ok: false,
      error: 'The step plan is running: wait for its end.',
    });
  });

  it('lets the user test by hand: a manual test is a gate with no agent', () => {
    let wf = applied({ ...TEMPLATE, steps: [step('try', 'manual-test', 'human')] });
    expect(nextAction(wf)).toMatchObject({ kind: 'gate', step: { id: 'try' } });
    wf = unwrap(openGate(wf, 'try', NOW));
    wf = unwrap(decideGate(wf, 'try', { decision: 'approve' }, NOW));
    expect(nextAction(wf)).toEqual({ kind: 'finished' });
  });
});

describe('a rework', () => {
  const REVIEWED: WorkflowTemplate = {
    ...TEMPLATE,
    steps: [
      step('implementation', 'implementation', 'auto'),
      step('performance-review', 'custom', 'auto', { prompt: 'Review the performance.' }),
      step('security-review', 'security-review', 'auto'),
      step('delivery', 'delivery', 'human'),
    ],
  };

  it('at the delivery gate sends the work back with the comment, and the gate opens again after it', () => {
    let wf = runAuto(applied({ ...TEMPLATE, steps: TEMPLATE.steps.slice(2) }));
    expect(state(wf, 'delivery')?.state).toBe('waiting');
    wf = unwrap(
      decideGate(wf, 'delivery', { decision: 'rework', comment: 'Rename it.' }, NOW, MODELS),
    );
    expect(state(wf, 'implementation')).toMatchObject({
      state: 'pending',
      feedback: 'Rename it.',
      model: 'medium',
    });
    expect(state(wf, 'review')?.state).toBe('pending');
    expect(state(wf, 'delivery')).toMatchObject({ state: 'pending', runs: 0 });
    expect(state(wf, 'delivery')?.approved).toBeUndefined();
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'implementation' } });
    wf = runAuto(wf);
    expect(state(wf, 'delivery')).toMatchObject({ state: 'waiting', runs: 0 });
  });

  it('goes to the latest step that can change the code, not to a step that only reads', () => {
    let wf = applied(REVIEWED);
    for (const id of ['implementation', 'performance-review']) {
      wf = unwrap(startStep(wf, id, NOW));
      wf = unwrap(reportStep(wf, id, { outcome: 'done', summary: 'Done.' }, MODELS, NOW));
    }
    wf = unwrap(startStep(wf, 'security-review', NOW));
    wf = unwrap(
      reportStep(
        wf,
        'security-review',
        { outcome: 'rework', summary: 'A secret is logged.' },
        MODELS,
        NOW,
      ),
    );
    expect(state(wf, 'implementation')).toMatchObject({
      state: 'pending',
      feedback: 'A secret is logged.',
    });
    expect(state(wf, 'performance-review')).toMatchObject({ state: 'pending' });
    expect(state(wf, 'performance-review')?.feedback).toBeUndefined();
    expect(nextAction(wf)).toMatchObject({ kind: 'run', step: { id: 'implementation' } });
  });
});

describe('a step that ends without a report', () => {
  it('waits to run again, its run counted', () => {
    let wf = applied(TEMPLATE, 'review');
    wf = unwrap(startStep(wf, 'review', NOW));
    wf = unwrap(interruptStep(wf, 'review', NOW));
    expect(state(wf, 'review')).toMatchObject({ state: 'pending', runs: 1 });
    expect(wf.events.at(-1)).toMatchObject({ kind: 'report', value: 'interrupted', by: 'engine' });
    expect(interruptStep(wf, 'review', NOW)).toEqual({
      ok: false,
      error: 'The step review is not running.',
    });
  });
});

describe('who changes a mode', () => {
  it('lets an agent make a step human, with its reason', () => {
    const result = unwrap(
      changeMode(
        applied(),
        'review',
        'human',
        { by: 'agent', reason: 'It touches the login.' },
        NOW,
      ),
    );
    expect(result.outcome).toBe('applied');
    expect(state(result.workflow, 'review')).toMatchObject({ mode: 'human', modeBy: 'agent' });
    expect(result.workflow.events.at(-1)).toMatchObject({
      kind: 'mode',
      by: 'agent',
      value: 'human',
      reason: 'It touches the login.',
    });
  });

  it('never lets an agent or the analysis make a step automatic', () => {
    expect(changeMode(applied(), 'plan', 'auto', { by: 'agent', reason: 'Easy.' }, NOW)).toEqual({
      ok: false,
      error: 'An agent cannot make a step automatic.',
    });
    // The analysis may only propose it: a card asks the user.
    const proposed = unwrap(
      changeMode(applied(), 'plan', 'auto', { by: 'analysis', reason: 'Trivial.' }, NOW),
    );
    expect(proposed.outcome).toBe('proposed');
    expect(state(proposed.workflow, 'plan')?.mode).toBe('human');
  });

  it("keeps the user's explicit choice over a recommendation and an escalation", () => {
    const wf = unwrap(changeMode(applied(), 'review', 'auto', { by: 'user' }, NOW)).workflow;
    const recommended = unwrap(
      changeMode(wf, 'review', 'human', { by: 'analysis', reason: 'Risky.' }, NOW),
    );
    expect(recommended.outcome).toBe('kept');
    expect(state(recommended.workflow, 'review')?.mode).toBe('auto');
    expect(
      unwrap(changeMode(wf, 'review', 'human', { by: 'agent', reason: 'Risky.' }, NOW)).outcome,
    ).toBe('kept');
  });

  it('lets an agent escalate a later step, not one already behind', () => {
    let wf = applied();
    wf = unwrap(startStep(wf, 'analysis', NOW));
    wf = unwrap(reportStep(wf, 'analysis', { outcome: 'done', summary: 'ok' }, MODELS, NOW));
    expect(changeMode(wf, 'analysis', 'human', { by: 'agent', reason: 'x' }, NOW)).toEqual({
      ok: false,
      error: 'The step analysis is done already.',
    });
  });

  it('takes effect at once on a step that waits: the gate closes when the user makes it automatic', () => {
    let wf = runAuto(applied());
    expect(state(wf, 'plan')?.state).toBe('waiting');
    wf = unwrap(changeMode(wf, 'plan', 'auto', { by: 'user' }, NOW)).workflow;
    expect(state(wf, 'plan')?.state).toBe('done');
  });

  it('takes effect at the next boundary on a step that runs', () => {
    let wf = applied(TEMPLATE, 'review');
    wf = unwrap(startStep(wf, 'review', NOW));
    wf = unwrap(changeMode(wf, 'review', 'human', { by: 'user' }, NOW)).workflow;
    expect(state(wf, 'review')?.state).toBe('running');
    wf = unwrap(
      reportStep(wf, 'review', { outcome: 'done', summary: 'Two remarks.' }, MODELS, NOW),
    );
    expect(state(wf, 'review')?.state).toBe('waiting');
  });
});

describe('who changes a model', () => {
  it('applies a more capable model from the analysis, and proposes a cheaper one', () => {
    const up = unwrap(
      changeModel(
        applied(),
        'implementation',
        'large',
        { by: 'analysis', reason: 'Concurrency.' },
        MODELS,
        NOW,
      ),
    );
    expect(up.outcome).toBe('applied');
    expect(state(up.workflow, 'implementation')).toMatchObject({
      model: 'large',
      modelBy: 'analysis',
    });
    const down = unwrap(
      changeModel(
        applied(),
        'review',
        'small',
        { by: 'analysis', reason: 'One line.' },
        MODELS,
        NOW,
      ),
    );
    expect(down.outcome).toBe('proposed');
    expect(state(down.workflow, 'review')?.model).toBe('large');
  });

  it('never moves a step to a cheaper model without the user', () => {
    expect(
      changeModel(applied(), 'review', 'small', { by: 'agent', reason: 'x' }, MODELS, NOW),
    ).toEqual({
      ok: false,
      error: 'Only the user or the analysis changes a model.',
    });
    const user = unwrap(changeModel(applied(), 'review', 'small', { by: 'user' }, MODELS, NOW));
    expect(user.outcome).toBe('applied');
    expect(state(user.workflow, 'review')).toMatchObject({ model: 'small', modelBy: 'user' });
    // The user's choice stays over a later proposal of the analysis.
    expect(
      unwrap(
        changeModel(user.workflow, 'review', 'large', { by: 'analysis', reason: 'x' }, MODELS, NOW),
      ).outcome,
    ).toBe('kept');
  });

  it('refuses a model it does not know, naming those it knows', () => {
    expect(changeModel(applied(), 'review', 'huge', { by: 'user' }, MODELS, NOW)).toEqual({
      ok: false,
      error: 'Unknown model huge: one of small, medium, large.',
    });
  });
});

describe("the ticket's stage", () => {
  it('follows the step the workflow is at', () => {
    expect(ticketStage(undefined)).toBe('triage');
    let wf = applied();
    expect(ticketStage(wf)).toBe('analysis');
    wf = runAuto(wf);
    expect(ticketStage(wf)).toBe('plan');
    wf = runAuto(unwrap(decideGate(wf, 'plan', { decision: 'approve' }, NOW)));
    expect(ticketStage(wf)).toBe('review');
  });
});

describe('humanEditing', () => {
  it('makes every automatic step that edits files human, as the engine, with the reason', () => {
    const { workflow, changed } = humanEditing(applied(), 'The agent asks first.', NOW);
    expect(changed).toEqual(['implementation']);
    expect(workflow.steps.find((s) => s.id === 'implementation')).toMatchObject({
      mode: 'human',
      modeBy: 'engine',
    });
    expect(workflow.events.at(-1)).toMatchObject({
      by: 'engine',
      kind: 'mode',
      value: 'human',
      reason: 'The agent asks first.',
    });
    // Steps that only read stay as they were.
    expect(workflow.steps.find((s) => s.id === 'analysis')?.mode).toBe('auto');
  });
});

describe('stepCost', () => {
  const at = (ts: string, costUsd?: number) => ({
    session: 's',
    ts,
    ...(costUsd !== undefined ? { costUsd } : {}),
  });

  it("is the figure the step's own process left: each process counts from zero", () => {
    expect(stepCost(at('2026-01-01T00:00:05.000Z', 0.3), '2026-01-01T00:00:00.000Z')).toBe(0.3);
  });

  it('is unknown when the figure is older than the step, or missing', () => {
    expect(stepCost(at('2025-12-31T23:59:59.000Z', 0.8), '2026-01-01T00:00:00.000Z')).toBe(
      undefined,
    );
    expect(stepCost(at('2026-01-01T00:00:05.000Z'), '2026-01-01T00:00:00.000Z')).toBeUndefined();
    expect(stepCost(undefined, '2026-01-01T00:00:00.000Z')).toBeUndefined();
  });
});

describe('addStepCost', () => {
  it('adds to what the step cost in its earlier runs', () => {
    const once = addStepCost(applied(), 'analysis', 0.25);
    const twice = addStepCost(once, 'analysis', 0.5);
    expect(twice.steps.find((s) => s.id === 'analysis')?.costUsd).toBe(0.75);
    expect(addStepCost(applied(), 'nope', 1)).toEqual(applied());
  });
});

describe('workflowCost', () => {
  it('sums the steps that have a cost, and is unknown when none has', () => {
    expect(workflowCost(applied())).toBeUndefined();
    const w = addStepCost(addStepCost(applied(), 'analysis', 0.1), 'plan', 0.2);
    expect(workflowCost(w)).toBe(0.3);
  });
});

describe('startStep', () => {
  it('records the process that runs the step, to tell later whether it still does', () => {
    const wf = unwrap(startStep(applied(), 'analysis', NOW, 4242));
    expect(state(wf, 'analysis')).toMatchObject({ state: 'running', runs: 1, runner: 4242 });
  });
});

describe('addPermissionRequests', () => {
  it('counts the permission requests a step still met, over its runs', () => {
    const w = addPermissionRequests(addPermissionRequests(applied(), 'plan', 1), 'plan', 2);
    expect(w.steps.find((s) => s.id === 'plan')?.permissionRequests).toBe(3);
    expect(addPermissionRequests(applied(), 'plan', 0)).toEqual(applied());
  });
});
