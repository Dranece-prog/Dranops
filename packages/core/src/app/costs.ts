// What sessions cost over time. The status line keeps, per session, a few marks
// of its running cost (the agent CLI's own figure, at API prices): one at least
// every quarter of an hour while it runs, the last one always current. Unlike
// the status files, these are kept, so a day's or a ticket's cost can be told
// after the sessions ended.

import type { Instance } from '../domain/instance.js';
import type { TicketRef } from '../domain/ticket.js';

export interface CostMark {
  readonly ts: string;
  /** The session's running cost at that time, in US dollars. */
  readonly costUsd: number;
}

export interface CostLedger {
  readonly session: string;
  readonly instance?: string;
  /** Oldest first. */
  readonly marks: readonly CostMark[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A ledger, tolerantly: a mark that cannot be read is left out. */
export function parseCostLedger(content: string): CostLedger | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || typeof value.session !== 'string' || value.session === '') {
    return undefined;
  }
  const marks: CostMark[] = [];
  for (const m of Array.isArray(value.marks) ? (value.marks as unknown[]) : []) {
    if (!isRecord(m) || typeof m.ts !== 'string' || Number.isNaN(Date.parse(m.ts))) continue;
    const cost = m.costUsd;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) continue;
    marks.push({ ts: m.ts, costUsd: cost });
  }
  marks.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const instance =
    typeof value.instance === 'string' && value.instance !== '' ? value.instance : undefined;
  return { session: value.session, ...(instance !== undefined ? { instance } : {}), marks };
}

/**
 * What was spent between each mark and the one before it, dated by the later
 * mark. A running cost that went down started again, as a resumed session's
 * does: everything it shows was spent since.
 */
function spending(ledger: CostLedger): { ts: string; usd: number }[] {
  let previous = 0;
  return ledger.marks.map((m) => {
    const usd = m.costUsd >= previous ? m.costUsd - previous : m.costUsd;
    previous = m.costUsd;
    return { ts: m.ts, usd };
  });
}

/** Cost per day; `dayOf` names the day a time falls in, in the user's time zone. */
export function costByDay(
  ledgers: readonly CostLedger[],
  dayOf: (iso: string) => string,
): Map<string, number> {
  const days = new Map<string, number>();
  for (const ledger of ledgers) {
    for (const s of spending(ledger)) {
      const day = dayOf(s.ts);
      days.set(day, (days.get(day) ?? 0) + s.usd);
    }
  }
  return days;
}

/** Cost per instance, every session it had added up; sessions of no instance left out. */
export function costByInstance(ledgers: readonly CostLedger[]): Map<string, number> {
  const costs = new Map<string, number>();
  for (const ledger of ledgers) {
    if (ledger.instance === undefined) continue;
    const total = spending(ledger).reduce((sum, s) => sum + s.usd, 0);
    costs.set(ledger.instance, (costs.get(ledger.instance) ?? 0) + total);
  }
  return costs;
}

export interface TicketCosts {
  readonly tickets: readonly { readonly ticket: TicketRef; readonly costUsd: number }[];
  /** A master's feature: its own cost and its children's. */
  readonly features: readonly { readonly master: string; readonly costUsd: number }[];
}

/**
 * Cost per ticket, from the instances that worked on it, and per feature. A
 * ticket or a feature none of whose instances recorded a cost is left out: its
 * cost is not known, which is not the same as nothing.
 */
export function ticketCosts(
  instances: readonly Pick<Instance, 'id' | 'ticket' | 'feature'>[],
  byInstance: ReadonlyMap<string, number>,
): TicketCosts {
  const tickets: { ticket: TicketRef; costUsd: number }[] = [];
  for (const instance of instances) {
    const ref = instance.ticket;
    const cost = byInstance.get(instance.id);
    if (!ref || cost === undefined) continue;
    const known = tickets.find((t) => t.ticket.source === ref.source && t.ticket.id === ref.id);
    if (known) known.costUsd += cost;
    else tickets.push({ ticket: ref, costUsd: cost });
  }
  const features: { master: string; costUsd: number }[] = [];
  for (const master of instances) {
    if (!master.feature) continue;
    const costs = [master.id, ...master.feature.children].flatMap((id) => {
      const cost = byInstance.get(id);
      return cost !== undefined ? [cost] : [];
    });
    if (costs.length > 0) {
      features.push({ master: master.id, costUsd: costs.reduce((a, b) => a + b, 0) });
    }
  }
  return { tickets, features };
}
