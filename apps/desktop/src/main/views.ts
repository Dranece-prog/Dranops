// From the core's records to what the window shows. Pure: tested without Electron.

import {
  formatEnvironment,
  quotaReadings,
  type Environment,
  type Instance,
  type Project,
  type SessionRow,
  type StatusFile,
  type Ticket,
} from '@dranops/core';

import type {
  InstanceView,
  Message,
  Overview,
  ProjectView,
  QuotaView,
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
  }));
}

/** The branch of the instance's main folder, else the one the transcript records. */
function branchOf(row: SessionRow): string | undefined {
  const own = row.instance?.folders?.[0]?.branch;
  if (own !== undefined) return own;
  const recorded = row.facts.gitBranch;
  return recorded !== undefined && recorded !== 'HEAD' ? recorded : undefined;
}

export function instanceView(row: SessionRow): InstanceView {
  const { facts, status, instance } = row;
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
  };
}

/**
 * The rows the overview lists: every instance not archived, and the other
 * sessions while they are not ended (like `dranops sessions`).
 */
export function listedRows(rows: readonly SessionRow[]): SessionRow[] {
  return rows.filter((r) =>
    r.instance ? r.instance.state !== 'archived' : r.status.status !== 'ended',
  );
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
    tickets: [],
    instances: [],
    quotas: [],
    notes: [],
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
