// Demo mode: fabricated projects, tickets and instances whose status follows a
// one-minute script. It never starts a process of any kind: nothing here
// imports a module that could.

import { EFFORT_LEVELS, MODELS, SHIPPED_TEMPLATES } from '@dranops/agent-claude';
import { localDay } from '@dranops/node';
import {
  branchName,
  isJobScope,
  readsOnly,
  decideCard,
  journalDay,
  HOST,
  parseEnvironment,
  STATUS_ORDER,
  type Card,
  type CostLedger,
  type JournalEntry,
  DEFAULT_APPEARANCE,
  type Appearance,
  type Language,
  type LaunchSet,
  type Note,
  type Service,
  type SessionStatus,
  type Workflow,
  type WorkflowStep,
  type WorkflowTemplate,
} from '@dranops/core';

import type {
  AgentDraft,
  AgentPlaceView,
  AgentProposalView,
  AgentView,
  BranchPlanView,
  InstanceView,
  LaunchChoice,
  Outcome,
  ProjectView,
  StartPreviewView,
  TicketDetail,
  TicketView,
} from '../shared/contract.js';
import type { Snapshot, Source } from './source.js';
import { serviceViews, withLaunchSets } from './service-views.js';
import { cardViews, noteViews, withCosts, withFeatures, type FeatureRecord } from './views.js';
import { templateViews, withTicketStages, withWorkflows } from './workflow-actions.js';

/** Length of the script; it starts over after that. */
export const DEMO_CYCLE_MS = 60_000;

interface Step {
  /** Seconds into the cycle. */
  readonly at: number;
  readonly status: SessionStatus;
  readonly detail?: string;
}

interface DemoInstance {
  readonly view: Omit<InstanceView, 'status' | 'detail' | 'since'>;
  readonly steps: readonly Step[];
}

const PROJECTS: readonly ProjectView[] = [
  { id: 'p-web', key: 'WEB', name: 'web-shop', environment: 'host', path: 'C:\\work\\web-shop' },
  { id: 'p-api', key: 'API', name: 'api', environment: 'host', path: 'C:\\work\\api' },
  {
    id: 'p-docs',
    key: 'DOCS',
    name: 'docs',
    environment: 'wsl:Ubuntu',
    path: '/home/user/docs',
  },
];

/** The demo's services: a tunnel at startup, a development server that waits for it. */
export const DEMO_SERVICES: readonly Service[] = [
  {
    id: 'svc-tunnel',
    name: 'Database tunnel',
    command: 'ssh -N -L 5433:db.example.com:5432 bastion',
    variables: [],
    start: 'startup',
    health: { kind: 'process' },
    port: 5433,
    createdAt: '2026-01-01T08:00:00.000Z',
  },
  {
    id: 'svc-web',
    name: 'Web dev server',
    command: 'npm run dev',
    variables: [{ name: 'NODE_ENV', value: 'development' }],
    start: 'startup',
    health: { kind: 'output', pattern: 'ready in' },
    port: 5173,
    waitFor: { kind: 'port', port: 5433 },
    projectId: 'p-web',
    createdAt: '2026-01-01T08:00:00.000Z',
  },
  {
    id: 'svc-docs',
    name: 'Docs preview',
    command: 'mkdocs serve',
    variables: [{ name: 'API_TOKEN', secret: true }],
    start: 'manual',
    health: { kind: 'port' },
    port: 8000,
    projectId: 'p-docs',
    createdAt: '2026-01-01T08:00:00.000Z',
  },
];

/** What the demo's service terminals print when they open. */
export const DEMO_SERVICE_SCREENS: Readonly<Record<string, string>> = {
  'service-svc-tunnel-1': 'Tunnel to db.example.com:5432 on localhost:5433.\r\n',
  'service-svc-web-1':
    '\r\n  VITE v5.4.2  ready in 312 ms\r\n\r\n  ➜  Local:   http://localhost:5173/\r\n',
};

const serviceProject = (p: ProjectView) => ({
  id: p.id,
  key: p.key,
  path: p.path,
  environment: parseEnvironment(p.environment) ?? HOST,
});

const local = (
  id: string,
  title: string,
  state: 'open' | 'closed',
  projectKeys: string[],
): TicketView => ({ id, title, state, projectKeys, source: 'local', labels: [], assignees: [] });

const issue = (number: number, title: string, extra: Partial<TicketView> = {}): TicketView => ({
  id: `SHOP-${String(number)}`,
  title,
  state: 'open',
  projectKeys: ['WEB'],
  source: 'github',
  labels: [],
  assignees: [],
  url: `https://github.com/example-owner/web-shop/issues/${String(number)}`,
  ...extra,
});

/** The demo's GitHub login, for `assignee:@me`. */
const DEMO_LOGIN = 'demo-user';

const TICKETS: readonly TicketView[] = [
  local('WEB-1', 'Checkout button misaligned on small screens', 'open', ['WEB']),
  local('WEB-2', 'Add a dark theme', 'open', ['WEB']),
  local('API-1', 'Rate limit the login endpoint', 'open', ['API']),
  local('API-2', 'Remove the old export route', 'closed', ['API']),
  local('DOCS-1', 'Document the deployment', 'open', ['DOCS', 'WEB']),
  issue(41, 'Cart total wrong with two discounts', {
    labels: ['bug'],
    assignees: [DEMO_LOGIN],
    milestone: 'Cycle 7',
  }),
  issue(42, 'Search ignores accents', { labels: ['bug', 'wontfix'] }),
  issue(43, 'Keyboard shortcuts for the cart', { labels: ['enhancement'] }),
  issue(38, 'Old banner still shown', { state: 'closed', labels: ['bug'] }),
];

/** What the demo shows for a ticket's branches, pull requests and instances. */
const DETAILS: Readonly<Record<string, Omit<TicketDetail, 'id'>>> = {
  'SHOP-41': {
    branches: [
      { project: 'WEB', name: 'fix/SHOP-41_cart-total', local: true, remote: true },
      { project: 'WEB', name: 'fix/SHOP-41-rounding', local: false, remote: true },
    ],
    pullRequests: [
      {
        project: 'WEB',
        number: 57,
        title: 'SHOP-41: cart total with two discounts',
        state: 'open',
        draft: true,
        branch: 'fix/SHOP-41_cart-total',
        branchKnown: true,
        url: 'https://github.com/example-owner/web-shop/pull/57',
      },
    ],
    instances: [],
    unreadable: [],
    stopped: [],
  },
  'WEB-1': {
    branches: [{ project: 'WEB', name: 'fix/WEB-1_checkout-button', local: true, remote: false }],
    pullRequests: [],
    instances: [
      {
        id: 'demo-0001',
        state: 'active',
        folders: [
          {
            project: 'WEB',
            path: 'C:\\work\\web-shop',
            worktree: false,
            branch: 'fix/WEB-1_checkout-button',
          },
        ],
      },
    ],
    unreadable: [],
    stopped: [],
  },
};

const INSTANCES: readonly DemoInstance[] = [
  {
    view: {
      key: 'demo-0001',
      instanceId: 'demo-0001',
      sessionId: 'demo-session-0001',
      title: 'Fix the checkout button layout',
      projectKey: 'WEB',
      ticketId: 'WEB-1',
      branch: 'fix/WEB-1_checkout-button',
      environment: 'host',
      cwd: 'C:\\work\\web-shop',
      costUsd: 0.42,
      contextPercent: 31,
      lastAnswer: 'The button now keeps its width below 400 px; the layout test passes.',
    },
    steps: [
      { at: 0, status: 'working' },
      { at: 8, status: 'needs-you:permission', detail: 'Bash' },
      { at: 20, status: 'working' },
      { at: 30, status: 'unread' },
    ],
  },
  {
    view: {
      key: 'demo-0002',
      instanceId: 'demo-0002',
      sessionId: 'demo-session-0002',
      title: 'Rate limiting for login',
      projectKey: 'API',
      ticketId: 'API-1',
      branch: 'feat/API-1_rate-limit-login',
      environment: 'host',
      cwd: 'C:\\work\\api',
      costUsd: 1.08,
      contextPercent: 57,
      lastAnswer: 'Should the limit apply per account or per address?',
    },
    steps: [
      { at: 0, status: 'working' },
      { at: 25, status: 'needs-you:question', detail: 'AskUserQuestion' },
      { at: 45, status: 'working' },
    ],
  },
  {
    view: {
      key: 'demo-0003',
      instanceId: 'demo-0003',
      sessionId: 'demo-session-0003',
      title: 'Deployment guide',
      projectKey: 'DOCS',
      ticketId: 'DOCS-1',
      branch: 'docs/DOCS-1_deployment',
      environment: 'wsl:Ubuntu',
      cwd: '/home/user/docs',
      costUsd: 0.006,
      contextPercent: 12,
      lastAnswer: 'The guide has three sections: build, configure, release.',
    },
    steps: [
      { at: 0, status: 'idle' },
      { at: 40, status: 'unread' },
    ],
  },
  {
    view: {
      key: 'demo-0004',
      instanceId: 'demo-0004',
      sessionId: 'demo-session-0004',
      title: 'Dark theme',
      projectKey: 'WEB',
      ticketId: 'WEB-2',
      branch: 'feat/WEB-2_dark-theme',
      environment: 'host',
      cwd: 'C:\\work\\web-shop-worktree',
      costUsd: 0.2,
    },
    steps: [{ at: 0, status: 'sleeping' }],
  },
  {
    view: {
      key: 'demo-0006',
      instanceId: 'demo-0006',
      sessionId: 'demo-session-0006',
      title: 'Release checklist',
      environment: 'host',
      cwd: 'C:\\Users\\user\\.dranops\\free\\demo-000',
      costUsd: 0.05,
    },
    steps: [{ at: 0, status: 'idle' }],
  },
  {
    view: {
      key: 'demo-0007',
      instanceId: 'demo-0007',
      sessionId: 'demo-session-0007',
      title: 'Checkout redesign',
      environment: 'host',
      cwd: 'C:\\Users\\user\\.dranops\\free\\demo-007',
      costUsd: 0.09,
      lastAnswer: 'WEB-1 is in progress; WEB-2 sleeps. Nothing needs you yet.',
    },
    steps: [{ at: 0, status: 'idle' }],
  },
  {
    view: {
      key: 'demo-0008',
      instanceId: 'demo-0008',
      sessionId: 'demo-session-0008',
      title: 'Orchestrator',
      environment: 'host',
      cwd: 'C:\\Users\\user\\.dranops\\free\\orchestrator',
      costUsd: 0.04,
      lastAnswer: 'Three projects; WEB-2 waits for a start, and I proposed an analysis.',
    },
    steps: [{ at: 0, status: 'idle' }],
  },
  {
    view: {
      key: 'demo-0009',
      instanceId: 'demo-0009',
      sessionId: 'demo-session-0009',
      title: 'Orders stay pending',
      environment: 'host',
      cwd: 'C:\\Users\\user\\.dranops\\free\\demo-009',
      costUsd: 0.03,
      lastAnswer: 'Let us read the worker log first: I proposed a command that only reads.',
    },
    steps: [{ at: 0, status: 'idle' }],
  },
  {
    view: {
      key: 'demo-session-0005',
      sessionId: 'demo-session-0005',
      title: 'Exploring the build scripts',
      environment: 'host',
      cwd: 'C:\\work',
      focusable: true,
    },
    steps: [{ at: 0, status: 'working', detail: '1 background task' }],
  },
  {
    view: {
      key: 'demo-session-0010',
      sessionId: 'demo-session-0010',
      title: 'Trying a stricter linter',
      environment: 'host',
      projectKey: 'WEB',
      cwd: 'C:\\work\\web-shop',
    },
    steps: [{ at: 0, status: 'ended' }],
  },
];

const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;
const bold = (text: string) => `\x1b[1m${text}\x1b[0m`;
const screen = (...lines: string[]) => `${lines.join('\r\n')}\r\n\r\n> `;

/** What each demo session terminal shows: written for the demo, nothing runs. */
export const DEMO_SCREENS: Readonly<Record<string, string>> = {
  'session-demo-0001': screen(
    dim('Demo session: web-shop, ticket WEB-1'),
    '',
    bold('> The checkout button overflows below 400 px.'),
    '',
    'I changed the button to keep its width and wrap its label.',
    dim('  src/checkout/button.css  +6 -2'),
    'The layout test passes.',
  ),
  'session-demo-0002': screen(
    dim('Demo session: api, ticket API-1'),
    '',
    bold('> Rate limit the login endpoint.'),
    '',
    'Should the limit apply per account or per address?',
  ),
  'session-demo-0006': screen(
    dim('Demo session: no project'),
    '',
    bold('> Draft a checklist for the next release.'),
    '',
    'Here is a first checklist: freeze, test, tag, notes, announce.',
  ),
  'session-demo-0007': screen(
    dim('Demo session: master of Checkout redesign, over WEB-1 and WEB-2'),
    '',
    bold('> Tell me where the feature stands.'),
    '',
    'WEB-1 is in progress; WEB-2 sleeps. Nothing needs you yet.',
  ),
  'session-demo-0008': screen(
    dim('Demo session: the orchestrator'),
    '',
    bold('> What waits for me?'),
    '',
    'Three projects; WEB-2 waits for a start, and I proposed an analysis.',
  ),
  'session-demo-0009': screen(
    dim('Demo session: support request HD-42, on production'),
    '',
    bold('> Orders stay pending since this morning.'),
    '',
    'Let us read the worker log first: I proposed a command that only reads.',
  ),
  'session-demo-0003': screen(
    dim('Demo session: docs, ticket DOCS-1'),
    '',
    'The guide has three sections: build, configure, release.',
  ),
};

/** The step an instance is at, `seconds` into the cycle. */
export function stepAt(steps: readonly Step[], seconds: number): Step {
  let current = steps[0] ?? { at: 0, status: 'idle' as const };
  for (const step of steps) if (step.at <= seconds) current = step;
  return current;
}

/** The demo's main folders taken by an instance, with the branch they are on. */
const HELD: Readonly<Record<string, { branch: string; instance: string; ticket: string }>> = {
  WEB: { branch: 'fix/WEB-1_checkout-button', instance: 'demo-000', ticket: 'WEB-1' },
};

/**
 * What a start would do in the demo, following the preflight's rules on its
 * fabricated repositories: WEB is held by an instance on WEB-1, SHOP-41 has two
 * live branches, and the distribution of DOCS is stopped.
 */
export function demoPreview(choice: LaunchChoice): StartPreviewView {
  const scope = choice.scope !== undefined && isJobScope(choice.scope) ? choice.scope : 'full';
  const ticket = TICKETS.find((t) => t.id === choice.ticket);
  const key = choice.project ?? ticket?.projectKeys[0];
  const main = PROJECTS.find((p) => p.key === key);
  const empty = { scope, projects: [], leftOut: [], warnings: [], blockers: [] };
  if (!main) return { environment: 'host', ...empty };
  const wanted = [...(ticket?.projectKeys ?? []), ...(choice.addProjects ?? [])].filter(
    (k, i, all) => k !== main.key && all.indexOf(k) === i && !choice.withoutProjects?.includes(k),
  );
  const side = (k: string) => PROJECTS.find((p) => p.key === k)?.environment;
  const leftOut = wanted.filter((k) => side(k) !== main.environment);
  if (main.environment.startsWith('wsl:')) {
    return { environment: main.environment, ...empty, leftOut, stopped: 'Ubuntu' };
  }
  const held = HELD[main.key];
  const path = held ? `C:\\Users\\user\\.dranops\\worktrees\\${main.key}` : main.path;
  const warnings: string[] = [];
  const blockers: string[] = [];
  let plan: BranchPlanView = { mode: 'stay' };
  const branches =
    ticket?.id === 'SHOP-41' ? ['fix/SHOP-41_cart-total', 'fix/SHOP-41-rounding'] : [];
  if (held?.ticket === ticket?.id && held) branches.push(held.branch);
  if (choice.noBranch === true) {
    if (held) warnings.push(`instance ${held.instance} also works in ${main.path}.`);
  } else if (choice.branch !== undefined) {
    plan = branches.includes(choice.branch)
      ? { mode: 'join', name: choice.branch, remoteOnly: choice.branch.endsWith('rounding') }
      : { mode: 'create', name: choice.branch, from: 'main' };
  } else if (branches.length > 1) {
    blockers.push(
      `Several branches exist for ${ticket?.id ?? ''}: ${branches.join(', ')}. Choose one with --branch <name>.`,
    );
  } else if (branches[0] !== undefined && held?.branch === branches[0]) {
    if (readsOnly(scope)) {
      plan = { mode: 'detached', from: held.branch };
      warnings.push(
        `${held.branch} is checked out in the project folder: this job gets a worktree at its last commit, on no branch, and cannot commit on it.`,
      );
    } else {
      blockers.push(
        `${held.branch} is checked out in the project folder: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.`,
        `Instance ${held.instance} already works on ${held.ticket}: continue it with dranops resume ${held.ticket}.`,
      );
    }
  } else if (ticket) {
    plan = readsOnly(scope)
      ? held
        ? { mode: 'detached', from: 'main' }
        : { mode: 'stay' }
      : { mode: 'create', name: branchName(ticket.id, ticket.title), from: 'main' };
    if (readsOnly(scope)) {
      warnings.push(`No branch carries ${ticket.id} yet: this job looks at main.`);
    }
  } else if (held) {
    plan = { mode: 'detached', from: 'main' };
  }
  if (blockers.length > 0) blockers.push('Or start on the current branch with --no-branch.');
  const others = wanted
    .filter((k) => !leftOut.includes(k))
    .map((k) => PROJECTS.find((p) => p.key === k))
    .filter((p): p is ProjectView => p !== undefined)
    .map((p) => ({ key: p.key, path: p.path, worktree: false, plan: { mode: 'stay' } as const }));
  // The demo's user has a project manager: a ticket's full job runs as it.
  const agent =
    choice.agent ??
    (ticket && scope === 'full' && choice.noManager !== true ? 'project-manager' : undefined);
  return {
    environment: main.environment,
    scope,
    ...(agent !== undefined ? { agent } : {}),
    projects: [
      {
        key: main.key,
        path,
        worktree: held !== undefined && choice.noBranch !== true,
        plan,
        ...(held ? { current: held.branch } : { current: 'main' }),
        suggestions: branches,
      },
      ...others,
    ],
    leftOut,
    warnings,
    blockers,
  };
}

const DEMO_HOME = 'C:\\Users\\user\\.claude\\agents';

/** The demo's agents at the start: two of the user's, one for WEB. */
function demoAgents(): Map<string, AgentView & { project?: string }> {
  return new Map([
    [
      'project-manager',
      {
        name: 'project-manager',
        description:
          'Manages the work on a ticket: splits it into steps and hands each to the agent that fits (project, part of a project or skill agents).',
        prompt: 'You manage the work on a ticket.',
        file: `${DEMO_HOME}\\project-manager.md`,
      },
    ],
    [
      'tester',
      {
        name: 'tester',
        description: 'Writes and runs the tests of a change, and says what fails and why.',
        prompt: 'You test a change.',
        model: 'haiku',
        file: `${DEMO_HOME}\\tester.md`,
      },
    ],
    [
      'web-developer',
      {
        project: 'WEB',
        name: 'web-developer',
        description: 'Develops in the project web-shop.',
        prompt: 'You develop in the project web-shop.',
        file: 'C:\\work\\web-shop\\.claude\\agents\\web-developer.md',
      },
    ],
  ]);
}

/** What the demo proposes until it exists: an agent for API, and two skill agents. */
const DEMO_PROPOSALS: readonly AgentProposalView[] = [
  {
    project: 'API',
    reason: 'project',
    name: 'api-developer',
    description:
      'Develops in the project api (C:\\work\\api): reads its code, changes it and runs its tests.',
    prompt: 'You develop in the project api.',
  },
  {
    reason: 'skill',
    name: 'security-reviewer',
    description:
      'Reviews a change for security: secrets, injections, permissions and unsafe input.',
    prompt: 'You review a change for security.',
  },
  {
    reason: 'skill',
    name: 'documenter',
    description:
      'Keeps the documentation in line with the code: user guides, comments, change notes.',
    prompt: 'You keep the documentation in line with the code.',
  },
];

/** Fabricated: what the demo's sessions cost, as the status line would keep it. */
function demoLedgers(nowMs: number): CostLedger[] {
  const mark = (hoursAgo: number, costUsd: number) => ({
    ts: new Date(nowMs - hoursAgo * 3600_000).toISOString(),
    costUsd,
  });
  return [
    { session: 'demo-c1', instance: 'demo-0001', marks: [mark(30, 1.8), mark(1, 2.35)] },
    { session: 'demo-c4', instance: 'demo-0004', marks: [mark(5, 0.6), mark(0.2, 1.15)] },
    { session: 'demo-c7', instance: 'demo-0007', marks: [mark(50, 0.4), mark(2, 0.55)] },
  ];
}

/** What the demo's records say of its instances: the master and its children. */
const RECORDS: readonly FeatureRecord[] = [
  ...INSTANCES.flatMap(({ view, steps }): FeatureRecord[] =>
    view.instanceId === undefined ||
    view.instanceId === 'demo-0007' ||
    view.instanceId === 'demo-0008' ||
    view.instanceId === 'demo-0009'
      ? []
      : [
          {
            id: view.instanceId,
            state: steps[0]?.status === 'sleeping' ? 'sleeping' : 'active',
            ...(view.ticketId !== undefined
              ? { ticket: { source: 'local' as const, id: view.ticketId } }
              : {}),
          },
        ],
  ),
  {
    id: 'demo-0007',
    state: 'active',
    role: 'master',
    feature: {
      name: 'Checkout redesign',
      tickets: [
        { source: 'local', id: 'WEB-1' },
        { source: 'local', id: 'WEB-2' },
      ],
      children: ['demo-0001', 'demo-0004'],
    },
  },
  { id: 'demo-0008', state: 'active', role: 'orchestrator' },
  {
    id: 'demo-0009',
    state: 'active',
    role: 'support',
    support: {
      channel: 'email',
      summary: 'Orders stay pending since this morning',
      ticket: 'HD-42',
      target: 'production',
      servers: ['app-1', 'db-1'],
      sshSide: { kind: 'host' },
    },
  },
];

/** The demo's workflow: API-1 on the standard template, its implementation running. */
const COSTS: Readonly<Record<string, number>> = { analysis: 0.42, plan: 0.31 };

function demoWorkflow(at: string): Workflow {
  const template = SHIPPED_TEMPLATES.find((t) => t.id === 'shipped-standard');
  const state = (id: string): WorkflowStep['state'] =>
    id === 'analysis' || id === 'plan' ? 'done' : id === 'implementation' ? 'running' : 'pending';
  return {
    instanceId: 'demo-0002',
    template: { id: 'shipped-standard', name: 'Standard', version: 1 },
    steps: (template?.steps ?? []).map((step) => ({
      ...step,
      state: state(step.id),
      modeBy: 'template',
      modelBy: 'template',
      runs: state(step.id) === 'pending' ? 0 : 1,
      ...(COSTS[step.id] !== undefined ? { costUsd: COSTS[step.id] } : {}),
    })),
    events: [{ at, by: 'user', stepId: 'plan', kind: 'gate', value: 'approve' }],
  };
}

const DEMO_CARDS: readonly Omit<Card, 'createdAt'>[] = [
  {
    id: 'card-demo-1',
    kind: 'dispatch',
    state: 'waiting',
    instanceId: 'demo-0001',
    reason: 'The dark theme touches the styles WEB-1 changes: an analysis first would help.',
    proposal: { ticket: 'WEB-2', scope: 'analyse' },
  },
  {
    id: 'card-demo-2',
    kind: 'agent',
    state: 'waiting',
    instanceId: 'demo-0002',
    reason: 'Each review of the api asks for the same checks.',
    proposal: {
      name: 'api-reviewer',
      project: 'API',
      description: 'Reviews changes to the api: security, tests and error handling.',
      prompt: 'You review changes to the api.',
      tools: ['Read', 'Grep', 'Glob'],
    },
  },
  {
    id: 'card-demo-3',
    kind: 'command',
    state: 'waiting',
    instanceId: 'demo-0009',
    reason: 'The worker log says why orders stay pending.',
    proposal: { server: 'app-1', command: 'tail -n 3 /var/log/orders/worker.log', class: 'read' },
  },
  {
    id: 'card-demo-4',
    kind: 'command',
    state: 'waiting',
    instanceId: 'demo-0009',
    reason:
      'Restarts the worker once its database password is fixed; it changes nothing else, and the pending orders are picked up again.',
    proposal: { server: 'app-1', command: 'systemctl restart orders-worker', class: 'write' },
  },
];

/** What the worker log of the demo's support request shows: fabricated, its password too. */
const DEMO_WORKER_LOG = [
  '2026-01-01 09:58:01 worker: picking up order 1042',
  '2026-01-01 09:58:02 worker: database refused the login, DB_PASSWORD=demo-only-value-17',
  '2026-01-01 09:58:02 worker: order 1042 stays pending',
];

/**
 * What a demo terminal answers to a command typed between capture marks: the
 * marks, with a fabricated log for the demo's tail and nothing run otherwise.
 */
export function demoCommandOutput(line: string): string | undefined {
  const match =
    /^printf '=%s=%s=\\n' DRANOPS-BEGIN ([a-z0-9]+); (.*); printf '\\n=%s=%s=%s=\\n' DRANOPS-END \1 "\$\?"$/.exec(
      line,
    );
  if (!match) return undefined;
  const id = match[1] ?? '';
  const reads = (match[2] ?? '').startsWith('tail ');
  const output = reads ? DEMO_WORKER_LOG : ['Demo mode: nothing runs here.'];
  return [
    `=DRANOPS-BEGIN=${id}=`,
    ...output,
    '',
    `=DRANOPS-END=${id}=${reads ? '0' : '1'}=`,
    '',
  ].join('\r\n');
}

export function demoSource(
  clock: () => number = Date.now,
  options: { readonly firstRun?: boolean } = {},
): Source {
  const agents = demoAgents();
  const started = clock();
  let language: Language = 'en';
  let appearance: Appearance = DEFAULT_APPEARANCE;
  // The demo shows the welcome only when asked to: it is a tour, not a first run.
  let welcomeDismissed = options.firstRun !== true;
  // The demo's GitHub project was read three hours before it started.
  let syncedAt = started - 3 * 3600_000;
  const filters: Record<string, string> = {};
  /** When each session was last seen, in ms. */
  const seen = new Map<string, number>();
  let cards: Card[] = DEMO_CARDS.map((c) => ({
    ...c,
    createdAt: new Date(started - 600_000).toISOString(),
  }));
  // Fabricated: a note an agent left two days ago, out of the journal's days.
  const notes: Note[] = [
    {
      id: 'demo-n1',
      createdAt: new Date(started - 2 * 86_400_000).toISOString(),
      text: 'The button overflows below 360 px: its label has to wrap.',
      author: 'agent',
      instanceId: 'demo-0001',
      ticket: 'WEB-1',
    },
  ];
  // Fabricated: a reminder left from the day before, and a meeting today.
  const dayOf = (ms: number) => localDay(new Date(ms).toISOString());
  let journalEntries: JournalEntry[] = [
    {
      id: 'demo-j1',
      day: dayOf(started - 86_400_000),
      kind: 'reminder',
      text: 'Ask for the new staging credentials',
      createdAt: new Date(started - 86_400_000).toISOString(),
    },
    {
      id: 'demo-j2',
      day: dayOf(started),
      kind: 'meeting',
      text: 'Checkout redesign review at 14:00',
      createdAt: new Date(started).toISOString(),
    },
  ];
  let workflows: Workflow[] = [demoWorkflow(new Date(started - 900_000).toISOString())];
  let templates: WorkflowTemplate[] = [];
  let services: Service[] = [...DEMO_SERVICES];
  let launchSets: LaunchSet[] = [
    {
      projectId: 'p-web',
      terminals: [
        { name: 'api', command: 'npm run api', waitFor: { kind: 'port', port: 5433 } },
        {
          name: 'web',
          command: 'npm run dev',
          waitFor: { kind: 'output', service: 'api', pattern: 'listening' },
        },
      ],
      updatedAt: '2026-01-01T08:00:00.000Z',
    },
  ];

  return {
    demo: true,
    watched: [],

    collect(): Promise<Snapshot> {
      const nowMs = clock();
      const elapsed = nowMs - started;
      const cycleStart = nowMs - (elapsed % DEMO_CYCLE_MS);
      const seconds = (elapsed % DEMO_CYCLE_MS) / 1000;
      const iso = (ms: number) => new Date(ms).toISOString();
      const listed: InstanceView[] = INSTANCES.map(({ view, steps }) => {
        const step = stepAt(steps, seconds);
        const since = cycleStart + step.at * 1000;
        // A displayed answer is read: unread becomes idle, as in the real app.
        const read = step.status === 'unread' && (seen.get(view.sessionId) ?? 0) >= since;
        return {
          ...view,
          // Its shells open where it works.
          ...(view.instanceId !== undefined && view.cwd !== undefined
            ? { place: { environment: view.environment, path: view.cwd } }
            : {}),
          status: read ? 'idle' : step.status,
          since: iso(since),
          ...(step.detail !== undefined && !read ? { detail: step.detail } : {}),
          ...(view.lastAnswer !== undefined ? { lastAnswerAt: iso(since) } : {}),
        };
      });
      const costless = withWorkflows(
        withFeatures(listed, RECORDS, workflows, iso(nowMs)),
        workflows,
      );
      const costed = withCosts(
        { instances: costless, tickets: withTicketStages(TICKETS, costless) },
        demoLedgers(nowMs),
        RECORDS,
        localDay,
        iso(nowMs),
      );
      const instances = costed.instances;
      const tickets = costed.tickets;
      instances.sort(
        (a, b) =>
          STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
          (a.since ?? '').localeCompare(b.since ?? ''),
      );
      return Promise.resolve({
        now: iso(nowMs),
        language,
        appearance,
        welcomeDismissed,
        // Fabricated: the demo clones nothing.
        supportTemplate: {
          path: '/home/user/support-kb',
          side: 'wsl:Ubuntu',
          prepare: './prepare.sh',
        },
        projects: withLaunchSets(PROJECTS, launchSets),
        tickets,
        ticketSyncs: [
          {
            projectKey: 'WEB',
            repo: 'example-owner/web-shop',
            syncedAt: iso(syncedAt),
            login: DEMO_LOGIN,
          },
        ],
        ticketFilters: { ...filters },
        efforts: [...EFFORT_LEVELS],
        instances,
        cards: cardViews(cards, instances),
        templates: templateViews(templates),
        models: [...MODELS],
        ...(costed.costs ? { costs: costed.costs } : {}),
        quotas: [
          {
            window: 'five-hour',
            used: 42,
            resetsAt: iso(nowMs + 2 * 3600_000),
            expired: false,
            at: iso(nowMs - 60_000),
          },
          {
            window: 'seven-day',
            used: 18,
            resetsAt: iso(nowMs + 4 * 86400_000),
            expired: false,
            at: iso(nowMs - 60_000),
          },
        ],
        notes: [],
        written: noteViews(notes, instances, tickets),
        services: serviceViews(services, PROJECTS.map(serviceProject)),
      });
    },

    markSeen(sessionIds) {
      for (const id of sessionIds) seen.set(id, clock());
      return Promise.resolve();
    },

    setLanguage(next: Language): Promise<Outcome> {
      language = next;
      return Promise.resolve({ ok: true });
    },

    setAppearance(next: Appearance): Promise<Outcome> {
      appearance = next;
      return Promise.resolve({ ok: true });
    },

    dismissWelcome(): Promise<Outcome> {
      welcomeDismissed = true;
      return Promise.resolve({ ok: true });
    },

    openTerminal(): Promise<Outcome> {
      return Promise.resolve({ ok: false, error: { key: 'error.demo' } });
    },

    adoptSession(): Promise<Outcome> {
      return Promise.resolve({ ok: false, error: { key: 'error.demo' } });
    },

    focusSession(): Promise<Outcome> {
      return Promise.resolve({ ok: false, error: { key: 'error.demo' } });
    },

    setTicketFilter(scope, text) {
      filters[scope] = text;
      return Promise.resolve({ ok: true });
    },

    // Nothing is read from GitHub: the demo's list only gets younger.
    syncTickets() {
      syncedAt = clock();
      return Promise.resolve({ ok: true });
    },

    listAgents() {
      const all = [...agents.values()];
      const place = (label: string, project?: string): AgentPlaceView => ({
        label,
        ...(project !== undefined ? { project } : {}),
        agents: all
          .filter((a) => a.project === project)
          .map(
            (a) =>
              Object.fromEntries(
                Object.entries(a).filter(([field]) => field !== 'project'),
              ) as unknown as AgentView,
          ),
        skipped: [],
      });
      return Promise.resolve({
        ok: true,
        view: {
          places: [
            place('user'),
            place('WEB', 'WEB'),
            place('API', 'API'),
            {
              label: 'DOCS',
              project: 'DOCS',
              unreadable: 'Ubuntu is stopped: its agents are read once it runs.',
              agents: [],
              skipped: [],
            },
          ],
          proposals: DEMO_PROPOSALS.filter((p) => !agents.has(p.name)),
        },
      });
    },

    // In memory only: nothing is written.
    createAgent(draft: AgentDraft) {
      if (agents.has(draft.name)) {
        return Promise.resolve({
          ok: false,
          error: { key: 'agents.exists', params: { name: draft.name } },
        });
      }
      const proposal = DEMO_PROPOSALS.find((p) => p.name === draft.name);
      const base = draft.proposed === true && proposal ? proposal : draft;
      const project = draft.project ?? (draft.proposed === true ? proposal?.project : undefined);
      agents.set(draft.name, {
        name: draft.name,
        description: base.description ?? '',
        prompt: base.prompt ?? '',
        ...(base.tools !== undefined ? { tools: base.tools } : {}),
        ...(base.model !== undefined ? { model: base.model } : {}),
        ...(draft.folder !== undefined ? { folder: draft.folder } : {}),
        ...(project !== undefined ? { project } : {}),
        file: `${project === undefined ? DEMO_HOME : `C:\\work\\${project.toLowerCase()}\\.claude\\agents`}\\${draft.name}.md`,
      });
      return Promise.resolve({ ok: true });
    },

    editAgent(draft: AgentDraft) {
      const agent = agents.get(draft.name);
      if (!agent) {
        return Promise.resolve({
          ok: false,
          error: { key: 'agents.missing', params: { name: draft.name } },
        });
      }
      agents.set(draft.name, {
        ...agent,
        ...(draft.description !== undefined ? { description: draft.description } : {}),
        ...(draft.prompt !== undefined ? { prompt: draft.prompt } : {}),
        ...(draft.tools !== undefined ? { tools: draft.tools } : {}),
        ...(draft.model !== undefined ? { model: draft.model } : {}),
      });
      return Promise.resolve({ ok: true });
    },

    // Nothing is fetched: the demo has no repository.
    fetchOrigin() {
      return Promise.resolve({ ok: true });
    },

    previewStart(choice) {
      return Promise.resolve({ ok: true, preview: demoPreview(choice) });
    },

    listTickets(projectKey, filter) {
      const open = filter === undefined;
      return Promise.resolve({
        ok: true,
        tickets: TICKETS.filter(
          (tk) =>
            (projectKey === undefined || tk.projectKeys.includes(projectKey)) &&
            (!open || tk.state === 'open'),
        ),
      });
    },

    cards() {
      return Promise.resolve([...cards]);
    },

    addCard(card) {
      cards.push(card);
      return Promise.resolve({ ok: true });
    },

    decideCard(id, state, outcome) {
      try {
        cards = decideCard(cards, id, state, outcome, new Date(clock()).toISOString());
        return Promise.resolve({ ok: true });
      } catch (e) {
        return Promise.resolve({
          ok: false,
          error: { key: 'error.command', params: { reason: (e as Error).message } },
        });
      }
    },

    notes() {
      return Promise.resolve([...notes]);
    },

    markNotesDelivered(ids, at) {
      for (const [i, note] of notes.entries()) {
        if (ids.includes(note.id) && note.deliveredAt === undefined) {
          notes[i] = { ...note, deliveredAt: at };
        }
      }
      return Promise.resolve({ ok: true });
    },

    addNote(note) {
      notes.push(note);
      return Promise.resolve({ ok: true });
    },

    journal(day, today, needsYou) {
      return Promise.resolve(
        journalDay({
          day,
          today,
          dayOf: localDay,
          instances: RECORDS,
          workflows,
          notes,
          ledgers: demoLedgers(clock()),
          cards,
          entries: journalEntries,
          needsYou,
        }),
      );
    },

    writeJournal(apply) {
      const result = apply(journalEntries);
      if (!result.ok) {
        return Promise.resolve({
          ok: false,
          error: { key: 'journal.refused', params: { reason: result.error } },
        });
      }
      journalEntries = result.value;
      return Promise.resolve({ ok: true });
    },

    workflows() {
      return Promise.resolve([...workflows]);
    },

    templates() {
      return Promise.resolve([...templates]);
    },

    services() {
      return Promise.resolve([...services]);
    },

    writeServices(apply) {
      services = apply(services);
      return Promise.resolve({ ok: true });
    },

    writeLaunchSets(apply) {
      launchSets = apply(launchSets);
      return Promise.resolve({ ok: true });
    },

    serviceProjects() {
      return Promise.resolve(PROJECTS.map(serviceProject));
    },

    saveTemplate(template) {
      templates = templates.some((t) => t.id === template.id)
        ? templates.map((t) => (t.id === template.id ? template : t))
        : [...templates, template];
      return Promise.resolve({ ok: true });
    },

    updateWorkflow(instanceId, apply) {
      const current = workflows.find((w) => w.instanceId === instanceId);
      if (!current) {
        return Promise.resolve({ ok: false, error: 'This instance follows no workflow.' });
      }
      const outcome = apply(current);
      if (outcome.ok) workflows = workflows.map((w) => (w === current ? outcome.value : w));
      return Promise.resolve(outcome);
    },

    ticketDetail(id) {
      if (!TICKETS.some((tk) => tk.id === id)) {
        return Promise.resolve({
          ok: false,
          error: { key: 'error.command', params: { reason: `no ticket ${id}` } },
        });
      }
      const detail = DETAILS[id] ?? {
        branches: [],
        pullRequests: [],
        instances: [],
        unreadable: [],
        stopped: [],
      };
      return Promise.resolve({ ok: true, detail: { id, ...detail } });
    },
  };
}
