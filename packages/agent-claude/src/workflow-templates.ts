import type {
  InstanceRole,
  JobScope,
  StepKind,
  StepMode,
  StepPermissions,
  TemplateStep,
  WorkflowTemplate,
} from '@dranops/core';

/**
 * The agent CLI's models, from the cheapest to the most capable: a step that
 * fails runs again on the next one. Only this adapter knows their names.
 */
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const;

/**
 * A command allowed alone or with arguments, in the agent CLI's Bash tool and
 * in its PowerShell tool (on Windows, agents run commands with either).
 */
const shell = (commands: readonly string[]): string[] =>
  commands.flatMap((command) =>
    ['Bash', 'PowerShell'].flatMap((tool) => [`${tool}(${command})`, `${tool}(${command} *)`]),
  );

/**
 * Reading the history and the changes, never changing them, and filtering what
 * a command printed: an agent pipes into these, and a refused pipe refuses the
 * whole command.
 */
const GIT_READ = [
  ...shell(['git log', 'git diff', 'git show', 'git status']),
  ...['grep', 'head', 'tail', 'wc'].map((filter) => `Bash(${filter} *)`),
  ...['Select-Object', 'Select-String'].map((filter) => `PowerShell(${filter} *)`),
];

/**
 * The common ways to run a project's tests: a step that changes the code is
 * asked to run them, and must not stop on a question.
 */
const TEST_RUNS = shell([
  'npm test',
  'npm run test',
  'pnpm test',
  'yarn test',
  'node --test',
  'npx vitest',
  'npx jest',
  'pytest',
  'python -m pytest',
  'go test',
  'cargo test',
  'dotnet test',
]);

/** Changing the code: its tests, and committing on the branch. */
const CODE_CHANGE = [...GIT_READ, ...shell(['git add', 'git commit']), ...TEST_RUNS];

/** The narrowest permissions that let each kind of step finish without a question. */
const PERMISSIONS: Record<StepKind, StepPermissions> = {
  analysis: { access: 'read', allow: GIT_READ },
  plan: { access: 'read', allow: GIT_READ },
  implementation: { access: 'edit', allow: CODE_CHANGE },
  'unit-tests': { access: 'edit', allow: CODE_CHANGE },
  review: { access: 'read', allow: [...GIT_READ, ...TEST_RUNS] },
  'security-review': { access: 'read', allow: [...GIT_READ, ...TEST_RUNS] },
  'manual-test': { access: 'read' },
  delivery: { access: 'read', allow: [...GIT_READ, ...shell(['git push'])] },
  custom: { access: 'read', allow: GIT_READ },
};

/** Steps of judgement keep a capable model; the others start on a cheaper one and are raised on failure. */
const MODEL: Record<StepKind, (typeof MODELS)[number]> = {
  analysis: 'opus',
  plan: 'opus',
  implementation: 'sonnet',
  'unit-tests': 'sonnet',
  review: 'opus',
  'security-review': 'opus',
  'manual-test': 'sonnet',
  delivery: 'sonnet',
  custom: 'sonnet',
};

/**
 * The permissions a step of this kind runs with: a template's editor does not
 * choose them. In a job that only tests, the tests step runs the tests and
 * changes nothing.
 */
export function stepPermissions(kind: StepKind, scope?: JobScope): StepPermissions {
  return scope === 'test' && kind === 'unit-tests' ? PERMISSIONS.review : PERMISSIONS[kind];
}

/** The model a new step of this kind starts on. */
export function defaultModel(kind: StepKind): string {
  return MODEL[kind];
}

/**
 * The model the roles of instances run on: the cheapest adequate one, since
 * they read summaries and propose, and a hierarchy multiplies sessions. A
 * support session reasons over logs, which this model does well enough; the
 * user can give another one when they start it.
 */
export const ROLE_MODELS: Readonly<Record<InstanceRole, string>> = {
  orchestrator: 'sonnet',
  master: 'sonnet',
  support: 'sonnet',
};

const step = (kind: StepKind, mode: StepMode): TemplateStep => ({
  id: kind,
  kind,
  mode,
  permissions: PERMISSIONS[kind],
  model: MODEL[kind],
});

/** The templates Dranops ships, per complexity; the user can edit or replace them. */
export const SHIPPED_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'shipped-trivial',
    name: 'Trivial fix',
    description: 'A small, well understood change: only the delivery waits for you.',
    version: 1,
    steps: [
      step('analysis', 'auto'),
      step('plan', 'auto'),
      step('implementation', 'auto'),
      step('review', 'auto'),
      step('delivery', 'human'),
    ],
  },
  {
    id: 'shipped-standard',
    name: 'Standard',
    description: 'You approve the plan and the delivery; the rest runs by itself.',
    version: 1,
    steps: [
      step('analysis', 'auto'),
      step('plan', 'human'),
      step('implementation', 'auto'),
      step('unit-tests', 'auto'),
      step('review', 'auto'),
      step('delivery', 'human'),
    ],
  },
  {
    id: 'shipped-critical',
    name: 'Critical',
    description: 'You approve the plan, both reviews and the delivery.',
    version: 1,
    steps: [
      step('analysis', 'auto'),
      step('plan', 'human'),
      step('implementation', 'auto'),
      step('unit-tests', 'auto'),
      step('review', 'human'),
      step('security-review', 'human'),
      step('delivery', 'human'),
    ],
  },
];
