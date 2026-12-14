import { describe, expect, it } from 'vitest';

import { templatesSpec } from '../store/collections.js';
import { checkTemplate, type TemplateStep, type WorkflowTemplate } from './workflow.js';

const step = (id: string, extra: Partial<TemplateStep> = {}): TemplateStep => ({
  id,
  kind: 'review',
  mode: 'auto',
  permissions: { access: 'read' },
  ...extra,
});
const template = (steps: TemplateStep[]): WorkflowTemplate => ({
  id: 'tpl-1',
  name: 'Mine',
  version: 1,
  steps,
});

describe('checkTemplate', () => {
  it('accepts a workflow of known steps', () => {
    expect(checkTemplate(template([step('review')]))).toEqual({ ok: true, value: true });
  });

  it('refuses what cannot run, saying why', () => {
    expect(checkTemplate(template([]))).toEqual({
      ok: false,
      error: 'A workflow needs at least one step.',
    });
    expect(checkTemplate(template([step('a'), step('a')]))).toEqual({
      ok: false,
      error: 'Two steps are named a: each step needs its own name.',
    });
    expect(checkTemplate(template([step('mine', { kind: 'custom' })]))).toEqual({
      ok: false,
      error: 'The custom step mine needs its prompt.',
    });
    expect(checkTemplate(template([step('try', { kind: 'manual-test' })]))).toEqual({
      ok: false,
      error: 'The step try is a manual test, done by the user: its mode is human.',
    });
    expect(checkTemplate({ ...template([step('a')]), name: ' ' })).toEqual({
      ok: false,
      error: 'A template needs a name.',
    });
  });
});

describe('templatesSpec', () => {
  it('refuses a stored template with a step kind it does not know', () => {
    const stored = { ...template([step('a')]), steps: [{ ...step('a'), kind: 'dance' }] };
    expect(templatesSpec.validate(stored).ok).toBe(false);
    expect(templatesSpec.validate(template([step('a')])).ok).toBe(true);
  });

  it('refuses a stored template that cannot run', () => {
    expect(templatesSpec.validate(template([]))).toMatchObject({ ok: false });
  });
});
