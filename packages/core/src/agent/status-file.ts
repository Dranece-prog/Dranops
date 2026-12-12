/** One quota window as the agent CLI reports it. */
export interface Quota {
  /** Percentage of the window used, 0 to 100. */
  readonly used: number;
  /** When the window resets, in seconds since the epoch. */
  readonly resetsAt?: number;
}

/** What the status line script kept for a session: cost, context and quotas. */
export interface StatusFile {
  readonly session: string;
  /** When the status line last ran for this session. */
  readonly ts: string;
  readonly instance?: string;
  readonly model?: string;
  readonly costUsd?: number;
  readonly contextPercent?: number;
  readonly fiveHour?: Quota;
  readonly sevenDay?: Quota;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const percent = (v: unknown): number | undefined => {
  const n = finite(v);
  return n !== undefined && n >= 0 && n <= 100 ? n : undefined;
};

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;

function quota(v: unknown): Quota | undefined {
  if (!isRecord(v)) return undefined;
  const used = percent(v.used);
  if (used === undefined) return undefined;
  const resetsAt = finite(v.resetsAt);
  return { used, ...(resetsAt !== undefined ? { resetsAt } : {}) };
}

/**
 * A status file, tolerantly: the file may be half written, or hold figures this
 * version does not know. A figure of the wrong kind is dropped, the rest kept; a
 * file without a session or a time gives nothing.
 */
export function parseStatusFile(content: string): StatusFile | undefined {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const session = text(value.session);
  const ts = text(value.ts);
  if (session === undefined || ts === undefined || Number.isNaN(Date.parse(ts))) return undefined;
  const cost = finite(value.costUsd);
  // 0% is what the status line says right after a compaction, until the next
  // answer; a live session is never really there (its own prompt weighs more).
  const reported = percent(value.contextPercent);
  const context = reported === 0 ? undefined : reported;
  const instance = text(value.instance);
  const model = text(value.model);
  const fiveHour = quota(value.fiveHour);
  const sevenDay = quota(value.sevenDay);
  return {
    session,
    ts,
    ...(instance !== undefined ? { instance } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(cost !== undefined && cost >= 0 ? { costUsd: cost } : {}),
    ...(context !== undefined ? { contextPercent: context } : {}),
    ...(fiveHour ? { fiveHour } : {}),
    ...(sevenDay ? { sevenDay } : {}),
  };
}

/** The status line runs on every update of a live session; silence means it stopped. */
export const STATUS_FRESH_MS = 10 * 60 * 1000;

export function isFresh(file: StatusFile, nowIso: string): boolean {
  return Date.parse(nowIso) - Date.parse(file.ts) <= STATUS_FRESH_MS;
}

export interface QuotaReading {
  readonly window: 'five-hour' | 'seven-day';
  /** Undefined once the window has reset: the usage is then unknown. */
  readonly used?: number;
  readonly resetsAt?: string;
  readonly expired: boolean;
  /** When the figure was read, and from which session. */
  readonly at: string;
  readonly session: string;
}

/**
 * The plan quotas are the account's, so every session reports the same ones:
 * each window comes from the newest reading that holds it. A window whose reset
 * time has passed has started over since: its figure is no longer true.
 */
export function quotaReadings(files: readonly StatusFile[], nowIso: string): QuotaReading[] {
  const newestFirst = [...files].sort((a, b) => b.ts.localeCompare(a.ts));
  const windows = [
    ['five-hour', 'fiveHour'],
    ['seven-day', 'sevenDay'],
  ] as const;
  const readings: QuotaReading[] = [];
  for (const [window, key] of windows) {
    const file = newestFirst.find((f) => f[key] !== undefined);
    const found = file?.[key];
    if (!file || !found) continue;
    const resetsAt =
      found.resetsAt !== undefined ? new Date(found.resetsAt * 1000).toISOString() : undefined;
    const expired = resetsAt !== undefined && Date.parse(resetsAt) <= Date.parse(nowIso);
    readings.push({
      window,
      ...(expired ? {} : { used: found.used }),
      ...(resetsAt !== undefined ? { resetsAt } : {}),
      expired,
      at: file.ts,
      session: file.session,
    });
  }
  return readings;
}
