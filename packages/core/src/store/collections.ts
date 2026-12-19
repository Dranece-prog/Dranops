import { parseEnvironment } from '../domain/environment.js';
import type { VerifiedVersion } from '../app/doctor.js';
import type { Instance } from '../domain/instance.js';
import {
  AGENT_SIDES,
  PROJECT_KEY_PATTERN,
  TRACKER_SERVICES,
  type Project,
} from '../domain/project.js';
import type { PullRequest, TicketSync } from '../domain/pull-request.js';
import { TICKET_CODE_PATTERN, TICKET_SOURCES, type Ticket } from '../domain/ticket.js';
import type { TicketFilterSetting } from '../app/ticket-filter.js';
import {
  arrayOf,
  isNonEmptyString,
  isOneOf,
  isString,
  matches,
  object,
  validator,
  type Check,
  isBoolean,
  isTrue,
} from './check.js';
import type { SeenMark } from '../app/sessions.js';
import { TABS_PANE, type TerminalLayout } from '../app/layouts.js';
import { paneIds, parseLayoutTree } from '../app/layout-tree.js';
import type { ScreenLayout } from '../app/windows.js';
import { LANGUAGES, type Settings } from '../domain/settings.js';
import { COLOUR_PATTERN, SCHEME_COLOURS, THEMES } from '../domain/appearance.js';
import { CARD_KINDS, CARD_STATES, type Card } from '../domain/card.js';
import type { Note } from '../domain/note.js';
import { DAY_PATTERN, JOURNAL_ENTRY_KINDS, type JournalEntry } from '../domain/journal.js';
import { HEALTH_KINDS, SERVICE_START_MODES, type Service } from '../domain/service.js';
import type { LaunchSet } from '../domain/launch-set.js';
import { INSTANCE_ROLES } from '../domain/role.js';
import { SUPPORT_CHANNELS } from '../domain/support.js';
import { JOB_SCOPES } from '../domain/scope.js';
import {
  ACCESS_LEVELS,
  CHANGE_AUTHORS,
  checkTemplate,
  STEP_KINDS,
  STEP_MODES,
  STEP_STATES,
  SUGGESTED_REVIEWS,
  WORKFLOW_EVENT_KINDS,
  type Workflow,
  type WorkflowTemplate,
} from '../domain/workflow.js';
import type { CollectionSpec } from './collection.js';

const isEnvironment: Check = (v) => {
  if (typeof v !== 'object' || v === null) return 'expected an environment';
  const { kind, distro } = v as Record<string, unknown>;
  if (kind === 'host') return undefined;
  if (kind === 'wsl' && typeof distro === 'string' && parseEnvironment(`wsl:${distro}`)) {
    return undefined;
  }
  return 'expected an environment';
};

/** Format 2 adds what earlier builds cannot read: they refuse it rather than drop it. */
const unchanged = (items: unknown[]): unknown[] => items;

const isTicketRef: Check = object({
  source: isOneOf([...TICKET_SOURCES]),
  id: matches(TICKET_CODE_PATTERN),
});

export const projectsSpec: CollectionSpec<Project> = {
  name: 'projects',
  // 2: the GitHub link. 3: the Linear or Asana link.
  version: 3,
  migrations: { 1: unchanged, 2: unchanged },
  validate: validator<Project>(
    object(
      {
        id: isNonEmptyString,
        key: matches(PROJECT_KEY_PATTERN),
        name: isNonEmptyString,
        environment: isEnvironment,
        path: isNonEmptyString,
        baseBranch: isNonEmptyString,
        agentSide: isOneOf([...AGENT_SIDES]),
        github: object({ repo: isNonEmptyString, key: matches(PROJECT_KEY_PATTERN) }),
        tracker: object({
          service: isOneOf([...TRACKER_SERVICES]),
          scope: isNonEmptyString,
          key: matches(PROJECT_KEY_PATTERN),
        }),
        createdAt: isNonEmptyString,
      },
      ['baseBranch', 'agentSide', 'github', 'tracker'],
    ),
  ),
};

export const ticketsSpec: CollectionSpec<Ticket> = {
  name: 'tickets',
  // 2: GitHub issues, with their labels, assignees, milestone and address.
  // 3: Linear issues and Asana tasks, with their id in the service.
  version: 3,
  migrations: { 1: unchanged, 2: unchanged },
  validate: validator<Ticket>(
    object(
      {
        ref: isTicketRef,
        title: isNonEmptyString,
        body: isString,
        state: isOneOf(['open', 'closed']),
        projectIds: arrayOf(isNonEmptyString, { nonEmpty: true }),
        createdAt: isNonEmptyString,
        updatedAt: isNonEmptyString,
        labels: arrayOf(isNonEmptyString),
        assignees: arrayOf(isNonEmptyString),
        milestone: isNonEmptyString,
        url: isString,
        externalId: isNonEmptyString,
      },
      ['labels', 'assignees', 'milestone', 'url', 'externalId'],
    ),
  ),
};

const isColour: Check = (v) =>
  typeof v === 'string' && COLOUR_PATTERN.test(v) ? undefined : 'expected a colour like #1a2b3c';

const isCount: Check = (v) =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? undefined : 'expected a number';

/** The pull requests of the projects linked to GitHub, as last synced. */
export const pullsSpec: CollectionSpec<PullRequest> = {
  name: 'pulls',
  version: 1,
  migrations: {},
  validate: validator<PullRequest>(
    object(
      {
        projectId: isNonEmptyString,
        number: isCount,
        title: isString,
        state: isOneOf(['open', 'closed', 'merged']),
        branch: isString,
        draft: isBoolean,
        url: isString,
        updatedAt: isString,
        closes: arrayOf(isNonEmptyString),
      },
      ['closes'],
    ),
  ),
};

export const ticketSyncsSpec: CollectionSpec<TicketSync> = {
  name: 'ticket-syncs',
  // 2: records of Linear and Asana reads.
  version: 2,
  migrations: { 1: unchanged },
  validate: validator<TicketSync>(
    object(
      {
        projectId: isNonEmptyString,
        syncedAt: isNonEmptyString,
        failure: object({ at: isNonEmptyString, reason: isString }),
        login: isNonEmptyString,
        source: isOneOf([...TRACKER_SERVICES]),
      },
      ['syncedAt', 'failure', 'login', 'source'],
    ),
  ),
};

/** The filter each ticket list was left with. */
export const ticketFiltersSpec: CollectionSpec<TicketFilterSetting> = {
  name: 'ticket-filters',
  version: 1,
  migrations: {},
  validate: validator<TicketFilterSetting>(object({ scope: isNonEmptyString, text: isString })),
};

export const seenSpec: CollectionSpec<SeenMark> = {
  name: 'seen',
  version: 1,
  migrations: {},
  validate: validator<SeenMark>(object({ sessionId: isNonEmptyString, seenAt: isNonEmptyString })),
};

export const instancesSpec: CollectionSpec<Instance> = {
  name: 'instances',
  // 2: instances on GitHub tickets. 3: the roles that coordinate, a master's feature.
  // 4: support sessions and their request. 5: the clone a support session works in.
  // 6: instances adopted from sessions started outside Dranops.
  version: 6,
  migrations: { 1: unchanged, 2: unchanged, 3: unchanged, 4: unchanged, 5: unchanged },
  validate: validator<Instance>(
    object(
      {
        id: isNonEmptyString,
        projectIds: arrayOf(isNonEmptyString),
        ticket: isTicketRef,
        sessionIds: arrayOf(isNonEmptyString),
        environment: isEnvironment,
        cwd: isNonEmptyString,
        state: isOneOf(['active', 'sleeping', 'archived']),
        createdAt: isNonEmptyString,
        lastSeenAt: isNonEmptyString,
        folders: arrayOf(
          object(
            {
              projectId: isNonEmptyString,
              path: isNonEmptyString,
              worktree: isBoolean,
              branch: isNonEmptyString,
            },
            ['branch'],
          ),
        ),
        role: isOneOf([...INSTANCE_ROLES]),
        feature: object({
          name: isNonEmptyString,
          tickets: arrayOf(isTicketRef),
          children: arrayOf(isNonEmptyString),
        }),
        support: object(
          {
            channel: isOneOf([...SUPPORT_CHANNELS]),
            summary: isNonEmptyString,
            ticket: isNonEmptyString,
            target: isNonEmptyString,
            servers: arrayOf(isNonEmptyString),
            sshSide: isEnvironment,
          },
          ['ticket'],
        ),
        supportClone: isNonEmptyString,
        adopted: isTrue,
      },
      ['ticket', 'folders', 'role', 'feature', 'support', 'supportClone', 'adopted'],
    ),
  ),
};

export const verifiedSpec: CollectionSpec<VerifiedVersion> = {
  name: 'verified',
  version: 1,
  migrations: {},
  validate: validator<VerifiedVersion>(
    object({ side: isNonEmptyString, version: isNonEmptyString, at: isNonEmptyString }),
  ),
};

/** A tree of panes that holds the tabs' pane. */
const isTerminalTree: Check = (v) => {
  const tree = parseLayoutTree(v);
  if (tree === undefined) return 'expected a tree of panes';
  return paneIds(tree).includes(TABS_PANE) ? undefined : `expected a "${TABS_PANE}" pane`;
};

/** Format 2 had one shell pinned beside the session: it becomes a tree of two panes. */
function pinnedToTree(items: unknown[]): unknown[] {
  return items.map((item) => {
    if (typeof item !== 'object' || item === null || !('pinned' in item)) return item;
    const { pinned, ...rest } = item as Record<string, unknown>;
    if (typeof pinned !== 'string' || pinned === '') return rest;
    return {
      ...rest,
      tree: {
        kind: 'split',
        axis: 'row',
        children: [
          { kind: 'pane', id: TABS_PANE },
          { kind: 'pane', id: pinned },
        ],
        sizes: [0.5, 0.5],
      },
    };
  });
}

/** How each instance's terminals are arranged in the desktop app. */
export const layoutsSpec: CollectionSpec<TerminalLayout> = {
  name: 'layouts',
  // 2: SSH terminals. 3: a tree of panes instead of one pinned shell.
  version: 3,
  migrations: { 1: unchanged, 2: pinnedToTree },
  validate: validator<TerminalLayout>(
    object(
      {
        instanceId: isNonEmptyString,
        shells: arrayOf(
          object(
            {
              id: isNonEmptyString,
              name: isNonEmptyString,
              ssh: isNonEmptyString,
              cwd: isNonEmptyString,
              environment: isEnvironment,
              tail: isString,
            },
            ['tail', 'name', 'ssh'],
          ),
        ),
        active: isNonEmptyString,
        tree: isTerminalTree,
        sessionOpen: isBoolean,
      },
      ['tree'],
    ),
  ),
};

const isFiniteNumber: Check = (v) =>
  typeof v === 'number' && Number.isFinite(v) ? undefined : 'expected a number';

const isBounds = object({
  x: isFiniteNumber,
  y: isFiniteNumber,
  width: isFiniteNumber,
  height: isFiniteNumber,
});

/** The desktop app's windows, per set of screens. */
export const windowsSpec: CollectionSpec<ScreenLayout> = {
  name: 'windows',
  version: 1,
  migrations: {},
  validate: validator<ScreenLayout>(
    object(
      {
        screens: isNonEmptyString,
        main: isBounds,
        detached: arrayOf(
          object({ instanceId: isNonEmptyString, pane: isNonEmptyString, bounds: isBounds }),
        ),
      },
      ['main'],
    ),
  ),
};

export const settingsSpec: CollectionSpec<Settings> = {
  name: 'settings',
  // 2: the template support sessions are cloned from. 3: how often to probe the quotas.
  // 4: the appearance, and the welcome dismissed.
  version: 4,
  migrations: { 1: unchanged, 2: unchanged, 3: unchanged },
  validate: validator<Settings>(
    object(
      {
        language: isOneOf([...LANGUAGES]),
        supportTemplate: object(
          { path: isNonEmptyString, environment: isEnvironment, prepare: isNonEmptyString },
          ['prepare'],
        ),
        quotaProbeMinutes: isCount,
        appearance: object(
          {
            theme: isOneOf([...THEMES]),
            scheme: object(
              {
                name: isNonEmptyString,
                background: isColour,
                foreground: isColour,
                cursor: isColour,
                selection: isColour,
                ...Object.fromEntries(SCHEME_COLOURS.map((c) => [c, isColour])),
              },
              ['cursor', 'selection'],
            ),
            sound: isBoolean,
          },
          ['scheme', 'sound'],
        ),
        welcomeDismissed: isBoolean,
      },
      ['supportTemplate', 'quotaProbeMinutes', 'appearance', 'welcomeDismissed'],
    ),
  ),
};

const isProposal: Check = (v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'expected an object';
  for (const value of Object.values(v)) {
    const ok =
      typeof value === 'string' ||
      (Array.isArray(value) && value.every((x) => typeof x === 'string'));
    if (!ok) return 'expected texts or lists of texts';
  }
  return undefined;
};

/** Proposals made by agents through the tools, and the user's decisions. */
export const cardsSpec: CollectionSpec<Card> = {
  name: 'cards',
  // 2: commands proposed by support sessions.
  version: 2,
  migrations: { 1: unchanged },
  validate: validator<Card>(
    object(
      {
        id: isNonEmptyString,
        kind: isOneOf([...CARD_KINDS]),
        state: isOneOf([...CARD_STATES]),
        createdAt: isNonEmptyString,
        decidedAt: isNonEmptyString,
        instanceId: isNonEmptyString,
        reason: isString,
        proposal: isProposal,
        outcome: isString,
      },
      ['decidedAt', 'instanceId', 'outcome'],
    ),
  ),
};

/** Notes on tickets and instances, by agents and the user. */
export const notesSpec: CollectionSpec<Note> = {
  name: 'notes',
  // 2: notes a master sends to a child, until they reach its session.
  version: 2,
  migrations: { 1: unchanged },
  validate: validator<Note>(
    object(
      {
        id: isNonEmptyString,
        createdAt: isNonEmptyString,
        text: isNonEmptyString,
        author: isOneOf(['agent', 'user']),
        instanceId: isNonEmptyString,
        ticket: isNonEmptyString,
        to: isNonEmptyString,
        from: isNonEmptyString,
        deliveredAt: isNonEmptyString,
      },
      ['instanceId', 'ticket', 'to', 'from', 'deliveredAt'],
    ),
  ),
};

const isPositive: Check = (v) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? undefined : 'expected a count';

const isAmount: Check = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? undefined : 'expected an amount';

const STEP_FIELDS = {
  id: isNonEmptyString,
  kind: isOneOf([...STEP_KINDS]),
  mode: isOneOf([...STEP_MODES]),
  permissions: object({ access: isOneOf([...ACCESS_LEVELS]), allow: arrayOf(isNonEmptyString) }, [
    'allow',
  ]),
  agent: isNonEmptyString,
  model: isNonEmptyString,
  title: isString,
  prompt: isString,
};
const STEP_OPTIONAL = ['agent', 'model', 'title', 'prompt'];

const isTemplate: Check = (v) => {
  const problem = object(
    {
      id: isNonEmptyString,
      name: isString,
      description: isString,
      projectId: isNonEmptyString,
      version: isPositive,
      steps: arrayOf(object(STEP_FIELDS, STEP_OPTIONAL)),
    },
    ['description', 'projectId'],
  )(v);
  if (problem !== undefined) return problem;
  const runs = checkTemplate(v as WorkflowTemplate);
  return runs.ok ? undefined : runs.error;
};

/** Workflow templates the user saved; the shipped ones come with the agent adapter. */
export const templatesSpec: CollectionSpec<WorkflowTemplate> = {
  name: 'templates',
  version: 1,
  migrations: {},
  validate: validator<WorkflowTemplate>(isTemplate),
};

/** The workflow of each instance that follows one. */
export const workflowsSpec: CollectionSpec<Workflow> = {
  name: 'workflows',
  version: 1,
  migrations: {},
  validate: validator<Workflow>(
    object(
      {
        instanceId: isNonEmptyString,
        template: object({ id: isNonEmptyString, name: isString, version: isPositive }),
        steps: arrayOf(
          object(
            {
              ...STEP_FIELDS,
              state: isOneOf([...STEP_STATES]),
              modeBy: isOneOf([...CHANGE_AUTHORS]),
              modelBy: isOneOf([...CHANGE_AUTHORS]),
              runs: isPositive,
              feedback: isString,
              summary: isString,
              approved: isBoolean,
              costUsd: isAmount,
              permissionRequests: isPositive,
              runner: isPositive,
            },
            [
              ...STEP_OPTIONAL,
              'feedback',
              'summary',
              'approved',
              'costUsd',
              'permissionRequests',
              'runner',
            ],
          ),
          { nonEmpty: true },
        ),
        events: arrayOf(
          object(
            {
              at: isNonEmptyString,
              by: isOneOf([...CHANGE_AUTHORS]),
              stepId: isNonEmptyString,
              kind: isOneOf([...WORKFLOW_EVENT_KINDS]),
              value: isString,
              reason: isString,
            },
            ['reason'],
          ),
        ),
        suggestions: arrayOf(
          object({
            review: isOneOf([...SUGGESTED_REVIEWS]),
            reason: isString,
            followed: isBoolean,
          }),
        ),
        scope: isOneOf(JOB_SCOPES.filter((scope) => scope !== 'full')),
        effort: isNonEmptyString,
        loggedAt: isNonEmptyString,
      },
      ['template', 'suggestions', 'scope', 'effort', 'loggedAt'],
    ),
  ),
};

const isPort: Check = (v) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535
    ? undefined
    : 'expected a port';

const isHealthCheck: Check = (v) => {
  const kind = (v as { kind?: unknown } | null)?.kind;
  if (typeof kind !== 'string' || !(HEALTH_KINDS as readonly string[]).includes(kind)) {
    return `kind: expected one of ${HEALTH_KINDS.join(', ')}`;
  }
  if (kind === 'output') return object({ kind: isString, pattern: isNonEmptyString })(v);
  if (kind === 'command') return object({ kind: isString, command: isNonEmptyString })(v);
  return undefined;
};

/** A variable; a secret one holds no value: its value is in the credential store. */
const isServiceVariable: Check = (v) => {
  const problem = object({ name: isNonEmptyString, value: isString, secret: isBoolean }, [
    'value',
    'secret',
  ])(v);
  if (problem !== undefined) return problem;
  const variable = v as { secret?: boolean; value?: string };
  return variable.secret === true && variable.value !== undefined
    ? 'a secret variable keeps no value here'
    : undefined;
};

const isWaitCondition: Check = (v) => {
  const kind = (v as { kind?: unknown } | null)?.kind;
  if (kind === 'port') return object({ kind: isString, port: isPort })(v);
  if (kind === 'output') {
    return object({ kind: isString, service: isNonEmptyString, pattern: isNonEmptyString })(v);
  }
  return 'kind: expected port or output';
};

export const servicesSpec: CollectionSpec<Service> = {
  name: 'services',
  version: 1,
  migrations: {},
  validate: validator<Service>(
    object(
      {
        id: isNonEmptyString,
        name: isNonEmptyString,
        command: isNonEmptyString,
        cwd: isNonEmptyString,
        variables: arrayOf(isServiceVariable),
        start: isOneOf([...SERVICE_START_MODES]),
        health: isHealthCheck,
        port: isPort,
        waitFor: isWaitCondition,
        projectId: isNonEmptyString,
        createdAt: isNonEmptyString,
      },
      ['cwd', 'port', 'waitFor', 'projectId'],
    ),
  ),
};

const isLaunchTerminal: Check = object(
  { name: isNonEmptyString, command: isNonEmptyString, waitFor: isWaitCondition },
  ['waitFor'],
);

export const launchSetsSpec: CollectionSpec<LaunchSet> = {
  name: 'launch-sets',
  version: 1,
  migrations: {},
  validate: validator<LaunchSet>(
    object({
      projectId: isNonEmptyString,
      terminals: arrayOf(isLaunchTerminal),
      updatedAt: isNonEmptyString,
    }),
  ),
};

export const journalSpec: CollectionSpec<JournalEntry> = {
  name: 'journal',
  version: 1,
  migrations: {},
  validate: validator<JournalEntry>(
    object(
      {
        id: isNonEmptyString,
        day: matches(DAY_PATTERN),
        kind: isOneOf([...JOURNAL_ENTRY_KINDS]),
        text: isNonEmptyString,
        createdAt: isNonEmptyString,
        doneAt: isNonEmptyString,
      },
      ['doneAt'],
    ),
  ),
};
