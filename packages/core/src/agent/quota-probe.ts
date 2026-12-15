// The quota probe: one short non-interactive run of the agent CLI, whose
// stream reports the plan's quota windows (docs/validation/v12.md). What it
// reports is kept as a status file, so the quotas are read the same way
// whether a session or the probe gave them.

import type { Quota, StatusFile } from './status-file.js';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A window as the stream gives it: a fraction used, and when it resets. */
function window(value: unknown): Quota | undefined {
  if (!isRecord(value)) return undefined;
  const used = value.utilization;
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 1) return undefined;
  const resetsAt = value.resetsAt;
  return {
    used: Math.round(used * 1000) / 10,
    ...(typeof resetsAt === 'number' && Number.isFinite(resetsAt) ? { resetsAt } : {}),
  };
}

/** Names the status file, so it must be safe as a file name. */
const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** The quota windows a probe run printed, as a status file; none when it printed none. */
export function probeStatus(stream: string, nowIso: string): StatusFile | undefined {
  for (const text of stream.split('\n')) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (!isRecord(value) || value.type !== 'rate_limit_event') continue;
    const info = value.rate_limit_info;
    const windows = isRecord(info) ? info.unifiedWindows : undefined;
    if (!isRecord(windows)) continue;
    const fiveHour = window(windows.five_hour);
    const sevenDay = window(windows.seven_day);
    if (!fiveHour && !sevenDay) continue;
    const id = value.session_id;
    return {
      session: typeof id === 'string' && SAFE_ID.test(id) ? id : 'probe',
      ts: nowIso,
      ...(fiveHour ? { fiveHour } : {}),
      ...(sevenDay ? { sevenDay } : {}),
    };
  }
  return undefined;
}

/**
 * Whether the scheduled probe should run: the user set how often, no quota
 * reading (a session's or a probe's) is newer than that, and the last attempt
 * is at least that old, so a failing probe is not tried again at once.
 */
export function probeDue(
  files: readonly StatusFile[],
  everyMinutes: number | undefined,
  nowIso: string,
  lastAttempt: string | undefined,
): boolean {
  if (everyMinutes === undefined) return false;
  const interval = everyMinutes * 60_000;
  const now = Date.parse(nowIso);
  if (lastAttempt !== undefined && now - Date.parse(lastAttempt) < interval) return false;
  return !files.some(
    (f) =>
      (f.fiveHour !== undefined || f.sevenDay !== undefined) && now - Date.parse(f.ts) < interval,
  );
}
