import { isFresh, quotaReadings, type QuotaReading } from '@dranops/core';

import type { Context } from '../context.js';
import { formatAge } from './sessions.js';

export const USAGE_USAGE = ['dranops usage'];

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

export async function usageCommand(_args: readonly string[], ctx: Context): Promise<void> {
  const now = ctx.now();
  const readings = quotaReadings(await ctx.hooks.allStatus(), now);
  if (readings.length === 0) {
    ctx.io.out(
      'No usage figures yet. Quotas are read from sessions started with Dranops, while they run.',
    );
    return;
  }
  for (const reading of readings) {
    ctx.io.out(`${LABELS[reading.window].padEnd(13)}  ${describe(reading, now)}`);
  }
}
