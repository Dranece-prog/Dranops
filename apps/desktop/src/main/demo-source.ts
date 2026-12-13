// Demo mode: fabricated projects, tickets and instances whose status follows a
// one-minute script. It never starts a process of any kind: nothing here
// imports a module that could.

import { STATUS_ORDER, type Language, type SessionStatus } from '@dranops/core';

import type {
  InstanceView,
  Outcome,
  ProjectView,
  TicketDetail,
  TicketView,
} from '../shared/contract.js';
import type { Snapshot, Source } from './source.js';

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
      key: 'demo-session-0005',
      sessionId: 'demo-session-0005',
      title: 'Exploring the build scripts',
      environment: 'host',
      cwd: 'C:\\work',
    },
    steps: [{ at: 0, status: 'working', detail: '1 background task' }],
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

export function demoSource(clock: () => number = Date.now): Source {
  const started = clock();
  let language: Language = 'en';
  // The demo's GitHub project was read three hours before it started.
  let syncedAt = started - 3 * 3600_000;
  const filters: Record<string, string> = {};
  /** When each session was last seen, in ms. */
  const seen = new Map<string, number>();

  return {
    demo: true,
    watched: [],

    collect(): Promise<Snapshot> {
      const nowMs = clock();
      const elapsed = nowMs - started;
      const cycleStart = nowMs - (elapsed % DEMO_CYCLE_MS);
      const seconds = (elapsed % DEMO_CYCLE_MS) / 1000;
      const iso = (ms: number) => new Date(ms).toISOString();
      const instances: InstanceView[] = INSTANCES.map(({ view, steps }) => {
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
      instances.sort(
        (a, b) =>
          STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
          (a.since ?? '').localeCompare(b.since ?? ''),
      );
      return Promise.resolve({
        now: iso(nowMs),
        language,
        projects: PROJECTS,
        tickets: TICKETS,
        ticketSyncs: [
          {
            projectKey: 'WEB',
            repo: 'example-owner/web-shop',
            syncedAt: iso(syncedAt),
            login: DEMO_LOGIN,
          },
        ],
        ticketFilters: { ...filters },
        instances,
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

    openTerminal(): Promise<Outcome> {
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

    ticketDetail(id) {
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
