// From the core's records to what the window shows. Pure: tested without Electron.

import {
  isDetachedTicket,
  costByDay,
  costByInstance,
  formatEnvironment,
  probeDue,
  quotaReadings,
  ticketCosts,
  type CostLedger,
  rollUp,
  type ChildState,
  type Card,
  type Environment,
  type Instance,
  type Note,
  type Project,
  type SessionFacts,
  type SessionRow,
  type StatusFile,
  type Ticket,
  type TicketFilterSetting,
  type TicketSync,
  type Workflow,
  ALL_PROJECTS_SCOPE,
} from '@dranops/core';

import type {
  CardView,
  NoteView,
  CostDaysView,
  FeatureView,
  InstanceView,
  Message,
  Overview,
  ProjectView,
  QuotaView,
  TicketDetail,
  TicketSyncView,
  TicketView,
} from '../shared/contract.js';

const environmentText = (environment: Environment): string => formatEnvironment(environment);

export function projectViews(projects: readonly Project[]): ProjectView[] {
  return projects.map((p) => ({
    id: p.id,
    key: p.key,
    name: p.name,
    environment: environmentText(p.environment),
    path: p.path,
  }));
}

export function ticketViews(
  tickets: readonly Ticket[],
  projects: readonly Project[],
): TicketView[] {
  return tickets.map((t) => ({
    id: t.ref.id,
    title: t.title,
    state: t.state,
    projectKeys: t.projectIds
      .map((id) => projects.find((p) => p.id === id)?.key)
      .filter((k): k is string => k !== undefined),
    source: t.ref.source,
    labels: t.labels ?? [],
    assignees: t.assignees ?? [],
    ...(t.milestone !== undefined ? { milestone: t.milestone } : {}),
    ...(t.url !== undefined ? { url: t.url } : {}),
    ...(isDetachedTicket(t, projects) ? { detached: true as const } : {}),
  }));
}

/** One line per link of a project, GitHub then Linear or Asana, whether it was synced or not. */
export function ticketSyncViews(
  projects: readonly Project[],
  syncs: readonly TicketSync[],
): TicketSyncView[] {
  const state = (sync: TicketSync | undefined) => ({
    ...(sync?.syncedAt !== undefined ? { syncedAt: sync.syncedAt } : {}),
    ...(sync?.failure ? { failure: sync.failure } : {}),
    ...(sync?.login !== undefined ? { login: sync.login } : {}),
  });
  return projects.flatMap((p) => {
    const lines: TicketSyncView[] = [];
    if (p.github) {
      const sync = syncs.find((s) => s.projectId === p.id && s.source === undefined);
      lines.push({ projectKey: p.key, repo: p.github.repo, ...state(sync) });
    }
    if (p.tracker) {
      const { service, scope } = p.tracker;
      const sync = syncs.find((s) => s.projectId === p.id && s.source === service);
      lines.push({ projectKey: p.key, repo: scope, source: service, ...state(sync) });
    }
    return lines;
  });
}

/** Stored filters by project id → by project key; those of removed projects are left out. */
export function ticketFilterViews(
  projects: readonly Project[],
  settings: readonly TicketFilterSetting[],
): Record<string, string> {
  const views: Record<string, string> = {};
  for (const { scope, text } of settings) {
    const key = scope === ALL_PROJECTS_SCOPE ? scope : projects.find((p) => p.id === scope)?.key;
    if (key !== undefined) views[key] = text;
  }
  return views;
}

type JsonRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is JsonRecord =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * What `dranops ticket show <id> --json` printed, as the window shows it;
 * undefined when it is not what that command prints.
 */
export function ticketDetailOf(json: string): TicketDetail | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !isRecord(parsed.ref) || !Array.isArray(parsed.branches)) {
    return undefined;
  }
  const states = ['open', 'closed', 'merged'] as const;
  return {
    id: str(parsed.ref.id),
    branches: list(parsed.branches)
      .filter(isRecord)
      .map((b) => ({
        project: str(b.project),
        name: str(b.name),
        local: b.local === true,
        remote: b.remote === true,
      })),
    pullRequests: list(parsed.pullRequests)
      .filter(isRecord)
      .map((p) => ({
        project: str(p.project),
        number: typeof p.number === 'number' ? p.number : 0,
        title: str(p.title),
        state: states.find((s) => s === p.state) ?? 'open',
        draft: p.draft === true,
        branch: str(p.branch),
        branchKnown: p.branchKnown === true,
        url: str(p.url),
      })),
    instances: list(parsed.instances)
      .filter(isRecord)
      .map((i) => ({
        id: str(i.id),
        state: str(i.state),
        folders: list(i.folders)
          .filter(isRecord)
          .map((f) => ({
            project: str(f.project),
            path: str(f.path),
            worktree: f.worktree === true,
            ...(typeof f.branch === 'string' ? { branch: f.branch } : {}),
          })),
      })),
    unreadable: list(parsed.unreadable).map(str),
    stopped: list(parsed.stopped)
      .filter(isRecord)
      .map((s) => ({ project: str(s.project), distro: str(s.distro) })),
  };
}

/** The branch of the instance's main folder, else the one the transcript records. */
function branchOf(row: SessionRow): string | undefined {
  const own = row.instance?.folders?.[0]?.branch;
  if (own !== undefined) return own;
  const recorded = row.facts.gitBranch;
  return recorded !== undefined && recorded !== 'HEAD' ? recorded : undefined;
}

/**
 * `focus`: the system can bring another application's window to the front
 * (Windows for now); a running session's window is then offered, unless it
 * runs inside WSL, whose processes lead to no Windows window.
 */
export function instanceView(
  row: SessionRow,
  options: { readonly focus?: boolean } = {},
): InstanceView {
  const { facts, status, instance } = row;
  const focusable =
    options.focus === true &&
    facts.alive === true &&
    facts.environment.kind === 'host' &&
    (facts.pids?.length ?? 0) > 0;
  const branch = branchOf(row);
  const cwd = instance?.cwd ?? facts.cwd;
  const main = instance?.folders?.[0];
  const place = main
    ? {
        environment: environmentText(row.project?.environment ?? instance.environment),
        path: main.path,
      }
    : instance
      ? { environment: environmentText(instance.environment), path: instance.cwd }
      : undefined;
  return {
    key: instance?.id ?? facts.sessionId,
    sessionId: facts.sessionId,
    environment: environmentText(instance?.environment ?? facts.environment),
    status: status.status,
    ...(instance ? { instanceId: instance.id } : {}),
    ...(facts.title !== undefined ? { title: facts.title } : {}),
    ...(row.project ? { projectKey: row.project.key } : {}),
    ...(instance?.ticket ? { ticketId: instance.ticket.id } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(status.detail !== undefined ? { detail: status.detail } : {}),
    ...(status.since !== undefined ? { since: status.since } : {}),
    ...(row.figures?.costUsd !== undefined ? { costUsd: row.figures.costUsd } : {}),
    ...(row.figures?.contextPercent !== undefined
      ? { contextPercent: row.figures.contextPercent }
      : {}),
    ...(facts.lastAnswer !== undefined ? { lastAnswer: facts.lastAnswer } : {}),
    ...(facts.lastAnswerAt !== undefined ? { lastAnswerAt: facts.lastAnswerAt } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(place ? { place } : {}),
    ...(instance?.adopted === true ? { adopted: true as const } : {}),
    ...(focusable ? { focusable: true as const } : {}),
  };
}

/**
 * The rows the overview lists: every instance not archived, and the other
 * sessions while they are not ended (like `dranops sessions`), or once ended
 * if the app saw them running (`remembered`): they can still be adopted.
 */
export function listedRows(
  rows: readonly SessionRow[],
  remembered: ReadonlySet<string> = new Set(),
): SessionRow[] {
  return rows.filter((r) =>
    r.instance
      ? r.instance.state !== 'archived'
      : r.status.status !== 'ended' || remembered.has(r.facts.sessionId),
  );
}

/** How long an ended session started outside Dranops stays listed after it was last seen running. */
export const OUTSIDE_KEPT_MS = 24 * 3600 * 1000;

/**
 * The sessions started outside Dranops the app saw running, with when it last
 * did: kept a day, forgotten once an instance owns them. Kept in memory only:
 * the agent CLI forgets an ended session's process, so this is the only way to
 * still list it.
 */
export function rememberOutside(
  memory: ReadonlyMap<string, string>,
  facts: readonly SessionFacts[],
  instances: readonly Instance[],
  now: string,
): Map<string, string> {
  const owned = new Set(instances.flatMap((i) => i.sessionIds));
  const next = new Map<string, string>();
  for (const [id, at] of memory) {
    if (!owned.has(id) && Date.parse(now) - Date.parse(at) <= OUTSIDE_KEPT_MS) next.set(id, at);
  }
  for (const f of facts) {
    if (f.alive === true && !owned.has(f.sessionId)) next.set(f.sessionId, now);
  }
  return next;
}

export function quotaViews(files: readonly StatusFile[], now: string): QuotaView[] {
  return quotaReadings(files, now).map((r) => ({
    window: r.window,
    expired: r.expired,
    at: r.at,
    ...(r.used !== undefined ? { used: r.used } : {}),
    ...(r.resetsAt !== undefined ? { resetsAt: r.resetsAt } : {}),
  }));
}

/** One note per distribution holding projects that is not running. */
export function stoppedDistroNotes(
  projects: readonly Project[],
  running: readonly string[],
): Message[] {
  const wanted = new Map<string, string>();
  for (const p of projects) {
    if (p.environment.kind === 'wsl') {
      wanted.set(p.environment.distro.toLowerCase(), p.environment.distro);
    }
  }
  const on = new Set(running.map((d) => d.toLowerCase()));
  return [...wanted]
    .filter(([lower]) => !on.has(lower))
    .map(([, distro]) => ({ key: 'note.distro-stopped', params: { distro } }));
}

/** The session ids the adapter must look for: those of the instances still listed. */
export function wantedSessions(instances: readonly Instance[]): string[] {
  return instances.filter((i) => i.state !== 'archived').flatMap((i) => i.sessionIds);
}

/**
 * What the window shows when a pass failed: the figures of the last pass that
 * worked, as old as they are, with the reason; an empty overview if none did.
 */
export function failedOverview(
  previous: Overview | undefined,
  reason: string,
  base: Pick<Overview, 'now' | 'demo' | 'pseudo'>,
): Overview {
  const error = { key: 'error.pass', params: { reason } } as const;
  if (previous) return { ...previous, error };
  return {
    ...base,
    language: 'en',
    projects: [],
    services: [],
    tickets: [],
    ticketSyncs: [],
    ticketFilters: {},
    efforts: [],
    templates: [],
    models: [],
    instances: [],
    quotas: [],
    cards: [],
    notes: [],
    written: [],
    error,
  };
}

/** The instance waiting the longest for the user: the oldest one that needs them. */
export function longestWait(instances: readonly InstanceView[]): InstanceView | undefined {
  let best: InstanceView | undefined;
  for (const i of instances) {
    const waiting = i.status.startsWith('needs-you:') || i.status === 'unread';
    if (!waiting) continue;
    if (!best || (i.since ?? '') < (best.since ?? '')) best = i;
  }
  return best;
}

/** The waiting cards, oldest first, each with the instance that proposed it. */
export function cardViews(cards: readonly Card[], instances: readonly InstanceView[]): CardView[] {
  return cards
    .filter((c) => c.state === 'waiting')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => {
      const from = instances.find(
        (i) => i.instanceId !== undefined && i.instanceId === c.instanceId,
      );
      const label = from && [from.ticketId, from.title].filter((x) => x !== undefined).join(' · ');
      return {
        id: c.id,
        kind: c.kind,
        createdAt: c.createdAt,
        // A session that coordinates is named by its role, not by its id.
        ...(label
          ? { from: label }
          : c.instanceId !== undefined && from?.role === undefined
            ? { from: c.instanceId }
            : {}),
        ...(from ? { fromKey: from.key } : {}),
        ...(from?.role !== undefined ? { fromRole: from.role } : {}),
        reason: c.reason,
        proposal: c.proposal,
      };
    });
}

/**
 * The notes that lead somewhere, newest first: on an instance that is listed,
 * or on a ticket that is known.
 */
export function noteViews(
  notes: readonly Note[],
  instances: readonly InstanceView[],
  tickets: readonly { readonly id: string }[],
): NoteView[] {
  return [...notes]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((n) => {
      const on = instances.find((i) => i.instanceId !== undefined && i.instanceId === n.instanceId);
      const ticket = tickets.find((tk) => tk.id === n.ticket);
      if (!on && !ticket) return [];
      return [
        {
          id: n.id,
          at: n.createdAt,
          author: n.author,
          text: n.text,
          ...(on ? { instanceKey: on.key } : {}),
          ...(ticket ? { ticketId: ticket.id } : {}),
        },
      ];
    });
}

/** What `withFeatures` reads of an instance record. */
export type FeatureRecord = Pick<
  Instance,
  'id' | 'state' | 'role' | 'feature' | 'ticket' | 'support'
>;

/**
 * The sessions that coordinate get their role, and a master its feature: where
 * each child stands, from its session as listed and its workflow. A child
 * archived, or no longer listed, keeps its place in the master's order.
 */
/** How long a session has ended before a step left to run counts as waiting for the user. */
const PAUSED_AFTER_MS = 30_000;

export function withFeatures(
  views: readonly InstanceView[],
  records: readonly FeatureRecord[],
  workflows: readonly Workflow[],
  now: string,
): InstanceView[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  /** Ended for longer than the time one step takes to follow another. */
  const paused = (view: InstanceView | undefined) =>
    (view?.status ?? 'ended') === 'ended' &&
    (view?.since === undefined || Date.parse(now) - Date.parse(view.since) >= PAUSED_AFTER_MS);
  const viewOf = new Map(views.map((v) => [v.instanceId ?? '', v]));
  return views.map((view) => {
    const record = view.instanceId !== undefined ? byId.get(view.instanceId) : undefined;
    if (record?.role === undefined) return view;
    if (record.support !== undefined) {
      const { sshSide, ...request } = record.support;
      return {
        ...view,
        role: record.role,
        support: { ...request, sshSide: formatEnvironment(sshSide) },
      };
    }
    if (record.feature === undefined) return { ...view, role: record.role };
    const children = record.feature.children.flatMap((id): ChildState[] => {
      const child = byId.get(id);
      if (!child) return [];
      const workflow = workflows.find((w) => w.instanceId === id);
      return [
        {
          instanceId: id,
          state: child.state,
          status: viewOf.get(id)?.status ?? 'ended',
          ...(paused(viewOf.get(id)) ? { paused: true } : {}),
          ...(child.ticket !== undefined ? { ticket: child.ticket.id } : {}),
          ...(workflow !== undefined ? { workflow } : {}),
        },
      ];
    });
    const rollup = rollUp(children);
    const feature: FeatureView = {
      name: record.feature.name,
      tickets: record.feature.tickets.map((t) => t.id),
      status: rollup.status,
      children: rollup.children.map((c) => ({
        key: c.instanceId,
        ...(c.ticket !== undefined ? { ticketId: c.ticket } : {}),
        standing: c.standing,
        ...(c.why !== undefined ? { why: c.why } : {}),
        ...(c.step !== undefined ? { step: c.step } : {}),
      })),
    };
    return { ...view, role: record.role, feature };
  });
}

const DAY_MS = 86_400_000;

/**
 * What the kept cost ledgers add: an instance's cost over all its sessions, a
 * ticket's and a feature's, and the cost of today, yesterday and the last seven
 * days. Without ledgers, the views keep the figures they had.
 */
export function withCosts(
  views: { readonly instances: readonly InstanceView[]; readonly tickets: readonly TicketView[] },
  ledgers: readonly CostLedger[],
  records: readonly FeatureRecord[],
  dayOf: (iso: string) => string,
  now: string,
): { instances: InstanceView[]; tickets: TicketView[]; costs?: CostDaysView } {
  if (ledgers.length === 0) return { instances: [...views.instances], tickets: [...views.tickets] };
  const byInstance = costByInstance(ledgers);
  const { tickets, features } = ticketCosts(records, byInstance);
  const featureCost = new Map(features.map((f) => [f.master, f.costUsd]));
  const instances = views.instances.map((v) => {
    const own = v.instanceId !== undefined ? byInstance.get(v.instanceId) : undefined;
    const feature = v.instanceId !== undefined ? featureCost.get(v.instanceId) : undefined;
    return {
      ...v,
      ...(own !== undefined ? { costUsd: own } : {}),
      ...(v.feature && feature !== undefined
        ? { feature: { ...v.feature, costUsd: feature } }
        : {}),
    };
  });
  const ticketViews = views.tickets.map((t) => {
    const cost = tickets.find((c) => c.ticket.source === t.source && c.ticket.id === t.id)?.costUsd;
    return cost !== undefined ? { ...t, costUsd: cost } : t;
  });
  const days = costByDay(ledgers, dayOf);
  const on = (daysAgo: number) =>
    days.get(dayOf(new Date(Date.parse(now) - daysAgo * DAY_MS).toISOString())) ?? 0;
  return {
    instances,
    tickets: ticketViews,
    costs: {
      today: on(0),
      yesterday: on(1),
      week: [0, 1, 2, 3, 4, 5, 6].reduce((s, d) => s + on(d), 0),
    },
  };
}

/** Whether the scheduled quota probe should run now (see `probeDue`). */
export function quotaProbeDue(
  overview: Pick<Overview, 'now' | 'quotas' | 'quotaProbeMinutes'>,
  lastAttempt: string | undefined,
): boolean {
  const readings = overview.quotas.map((q) => ({
    session: q.window,
    ts: q.at,
    fiveHour: { used: q.used ?? 0 },
  }));
  return probeDue(readings, overview.quotaProbeMinutes, overview.now, lastAttempt);
}
