import { checkTemplate, type StepKind, type WorkflowTemplate } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { MODELS, SHIPPED_TEMPLATES, stepPermissions } from './workflow-templates.js';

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

  it('let the steps that change the code run the tests without a question, and only them', () => {
    for (const kind of ['implementation', 'unit-tests'] as const) {
      const allow = stepPermissions(kind).allow ?? [];
      for (const command of ['npm test', 'npm run test', 'node --test', 'npx vitest', 'pytest']) {
        expect(allow).toContain(`Bash(${command})`);
        expect(allow).toContain(`Bash(${command} *)`);
      }
    }
    for (const kind of ['analysis', 'plan', 'delivery'] as const) {
      expect(stepPermissions(kind).allow?.some((rule) => rule.includes('test'))).toBe(false);
    }
  });

  it('let the reviews run the tests, and every step filter what a command printed', () => {
    for (const kind of ['review', 'security-review'] as const) {
      expect(stepPermissions(kind).access).toBe('read');
      expect(stepPermissions(kind).allow).toContain('Bash(npm test)');
      expect(stepPermissions(kind).allow).toContain('Bash(node --test *)');
    }
    for (const kind of ['analysis', 'plan', 'implementation', 'review', 'delivery'] as const) {
      for (const filter of ['grep', 'head', 'tail', 'wc']) {
        expect(stepPermissions(kind).allow).toContain(`Bash(${filter} *)`);
      }
    }
  });

  it("give the agent CLI's PowerShell tool the same commands as its Bash tool", () => {
    for (const kind of ['analysis', 'implementation', 'review', 'delivery'] as const) {
      const allow = stepPermissions(kind).allow ?? [];
      // Filtering differs: grep and the like in Bash, Select-Object and Select-String in PowerShell.
      const commands = allow.filter(
        (r) => r.startsWith('Bash(') && !/^Bash\((grep|head|tail|wc) /.test(r),
      );
      for (const rule of commands) {
        expect(allow).toContain(rule.replace(/^Bash\(/, 'PowerShell('));
      }
      expect(allow).toContain('PowerShell(Select-Object *)');
      expect(allow).toContain('PowerShell(Select-String *)');
    }
    expect(stepPermissions('implementation').allow).toContain('PowerShell(npm test *)');
  });

  it('order the models from the cheapest to the most capable', () => {
    expect(MODELS).toEqual(['haiku', 'sonnet', 'opus', 'fable']);
  });
});
