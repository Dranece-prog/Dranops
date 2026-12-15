import { parseArgs } from 'node:util';

import {
  costByDay,
  costByInstance,
  instancesSpec,
  isFresh,
  probeStatus,
  quotaReadings,
  ticketCosts,
  type QuotaReading,
} from '@dranops/core';

import { CommandError, type Context } from '../context.js';
import { formatAge } from './sessions.js';

export const USAGE_USAGE = ['dranops usage [--tickets | --probe]'];

/** 45m, 3h, 3h 20m, 2d, 2d 3h: the two largest units, the second left out when zero. */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(rest)}m`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `${String(days)}d` : `${String(days)}d ${String(restHours)}h`;
}

const LABELS: Record<QuotaReading['window'], string> = {
  'five-hour': '5-hour window',
  'seven-day': '7-day window',
};

function describe(reading: QuotaReading, now: string): string {
  const age = formatAge(reading.at, now);
  if (reading.expired) {
    return `reset since the last reading (${age} ago): usage not known`;
  }
  const used = `${String(Math.round(reading.used ?? 0))}% used`;
  const resets =
    reading.resetsAt !== undefined
      ? `, resets in ${formatDuration(Date.parse(reading.resetsAt) - Date.parse(now))}`
      : '';
  const fresh = isFresh({ session: reading.session, ts: reading.at }, now);
  return `${used}${resets} (reading ${age} ago${fresh ? '' : ', may be out of date'})`;
}

const usd = (amount: number): string =>
  amount > 0 && amount < 0.01 ? '<$0.01' : `$${amount.toFixed(2)}`;

const DAY_MS = 86_400_000;

async function costPerDay(ctx: Context, now: string): Promise<string | undefined> {
  const ledgers = await ctx.hooks.costs();
  if (ledgers.length === 0) return undefined;
  const days = costByDay(ledgers, ctx.dayOf);
  const on = (daysAgo: number) =>
    days.get(ctx.dayOf(new Date(Date.parse(now) - daysAgo * DAY_MS).toISOString())) ?? 0;
  const week = [0, 1, 2, 3, 4, 5, 6].reduce((sum, d) => sum + on(d), 0);
  return `Cost at API prices: today ${usd(on(0))}, yesterday ${usd(on(1))}, last 7 days ${usd(week)}.`;
}

async function costPerTicket(ctx: Context): Promise<void> {
  const ledgers = await ctx.hooks.costs();
  if (ledgers.length === 0) {
    ctx.io.out('No cost recorded yet. It is kept from sessions started with Dranops.');
    return;
  }
  const loaded = await ctx.store.load(instancesSpec);
  const instances = loaded.ok ? loaded.value : [];
  const { tickets, features } = ticketCosts(instances, costByInstance(ledgers));
  const table = (rows: readonly { readonly name: string; readonly cost: number }[]) => {
    const width = Math.max(...rows.map((r) => r.name.length));
    for (const r of rows) ctx.io.out(`  ${r.name.padEnd(width)}  ${usd(r.cost)}`);
  };
  if (tickets.length > 0) {
    ctx.io.out('Cost per ticket, at API prices:');
    table(tickets.map((t) => ({ name: t.ticket.id, cost: t.costUsd })));
  }
  if (features.length > 0) {
    ctx.io.out('Cost per feature, its master and its instances together:');
    table(
      features.map((f) => ({
        name: instances.find((i) => i.id === f.master)?.feature?.name ?? f.master,
        cost: f.costUsd,
      })),
    );
  }
  if (tickets.length === 0 && features.length === 0) {
    ctx.io.out('No ticket has a recorded cost yet.');
  }
}

/** Reads the quotas with one short run of the agent CLI, kept as a session's would be. */
async function probe(ctx: Context): Promise<void> {
  ctx.io.out(
    'Reading the quotas: one short non-interactive run of the agent CLI (one model call).',
  );
  const printed = await ctx.probeQuotas();
  if (!printed.ok) throw new CommandError(printed.error);
  const status = probeStatus(printed.value, ctx.now());
  if (!status) throw new CommandError('The agent CLI did not report the quotas.');
  await ctx.hooks.writeStatus(status);
}

export async function usageCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      tickets: { type: 'boolean', default: false },
      probe: { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values.tickets) {
    await costPerTicket(ctx);
    return;
  }
  if (values.probe) await probe(ctx);
  const now = ctx.now();
  const readings = quotaReadings(await ctx.hooks.allStatus(), now);
  if (readings.length === 0) {
    ctx.io.out(
      'No usage figures yet. Quotas are read from sessions started with Dranops, while they run.',
    );
  }
  for (const reading of readings) {
    ctx.io.out(`${LABELS[reading.window].padEnd(13)}  ${describe(reading, now)}`);
  }
  const costs = await costPerDay(ctx, now);
  if (costs !== undefined) ctx.io.out(costs);
}
