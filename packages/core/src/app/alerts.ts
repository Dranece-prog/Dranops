import type { SessionStatus, StatusResult } from '../agent/status.js';

/** A state must still hold this long to alert: a turn that chains on its own never does. */
export const ALERT_DELAY_MS = 5000;

/** States the user is told about. */
export function isAlerting(status: SessionStatus): boolean {
  return status === 'unread' || status.startsWith('needs-you:');
}

interface Entry {
  readonly status: SessionStatus;
  readonly enteredAt: number;
  readonly alerted: boolean;
}

/** What the alerts remember between two looks, per session or instance. */
export type AlertMemory = ReadonlyMap<string, Entry>;

export interface Watched<T> {
  readonly key: string;
  readonly status: StatusResult;
  readonly item: T;
}

/**
 * One alert per entry into an alerting state, once it has held for
 * `ALERT_DELAY_MS`. Without a memory (the first look) nothing alerts: what is
 * already there when watching starts is known.
 */
export function nextAlerts<T>(
  memory: AlertMemory | undefined,
  watched: readonly Watched<T>[],
  nowIso: string,
): { readonly memory: AlertMemory; readonly alerts: Watched<T>[] } {
  const now = Date.parse(nowIso);
  const next = new Map<string, Entry>();
  const alerts: Watched<T>[] = [];
  for (const w of watched) {
    const before = memory?.get(w.key);
    let entry: Entry =
      before?.status === w.status.status
        ? before
        : { status: w.status.status, enteredAt: now, alerted: memory === undefined };
    if (!entry.alerted && isAlerting(entry.status) && now - entry.enteredAt >= ALERT_DELAY_MS) {
      entry = { ...entry, alerted: true };
      alerts.push(w);
    }
    next.set(w.key, entry);
  }
  return { memory: next, alerts };
}
