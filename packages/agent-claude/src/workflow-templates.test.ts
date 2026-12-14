import { checkTemplate, type StepKind, type WorkflowTemplate } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { MODELS, SHIPPED_TEMPLATES } from './workflow-templates.js';

const rows = (template: WorkflowTemplate | undefined) =>
  template?.steps.map((s) => `${s.kind}:${s.mode}`);
const shipped = (id: string) => SHIPPED_TEMPLATES.find((t) => t.id === id);
const JUDGEMENT: readonly StepKind[] = ['analysis', 'plan', 'review', 'security-review'];

describe('shipped templates', () => {
  it('trivial fix: everything automatic but the delivery', () => {
    expect(rows(shipped('shipped-trivial'))).toEqual([
      'analysis:auto',
      'plan:auto',
      'implementation:auto',
      'review:auto',
      'delivery:human',
    ]);
  });

  it('standard: the user approves the plan and the delivery', () => {
    expect(rows(shipped('shipped-standard'))).toEqual([
      'analysis:auto',
      'plan:human',
      'implementation:auto',
      'unit-tests:auto',
      'review:auto',
      'delivery:human',
    ]);
  });

  it('critical: the user approves the plan, both reviews and the delivery', () => {
    expect(rows(shipped('shipped-critical'))).toEqual([
      'analysis:auto',
      'plan:human',
      'implementation:auto',
      'unit-tests:auto',
      'review:human',
      'security-review:human',
      'delivery:human',
    ]);
  });

  it('can all run, and keep a capable model on the steps of judgement', () => {
    for (const template of SHIPPED_TEMPLATES) {
      expect(checkTemplate(template)).toEqual({ ok: true, value: true });
      for (const step of template.steps) {
        expect(MODELS).toContain(step.model);
        if (JUDGEMENT.includes(step.kind)) expect(step.model).toBe('opus');
        else expect(step.model).toBe('sonnet');
      }
    }
  });

  it('give each step the narrowest permissions that let it finish', () => {
    for (const template of SHIPPED_TEMPLATES) {
      for (const step of template.steps) {
        const edits = step.kind === 'implementation' || step.kind === 'unit-tests';
        expect(step.permissions.access).toBe(edits ? 'edit' : 'read');
      }
    }
  });

  it('order the models from the cheapest to the most capable', () => {
    expect(MODELS).toEqual(['haiku', 'sonnet', 'opus', 'fable']);
  });
});
