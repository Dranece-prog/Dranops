import type { SessionFacts } from './session.js';

export type SessionStatus =
  | 'ended'
  | 'blocked'
  | 'needs-you:question'
  | 'needs-you:interrupted'
  | 'working'
  | 'unread'
  | 'idle'
  // Instances put aside by the user; never derived from a session.
  | 'sleeping'
  | 'archived';

export interface StatusResult {
  readonly status: SessionStatus;
  /** When the current status started, when known. */
  readonly since?: string;
  readonly detail?: string;
}

/** A write this recent proves the session is working. */
export const WORKING_WINDOW_MS = 90_000;
/** Silence this long in the middle of a turn means it was interrupted. */
export const INTERRUPTED_AFTER_MS = 15 * 60_000;

const elapsed = (from: string | undefined, now: number): number =>
  from === undefined ? Number.POSITIVE_INFINITY : now - Date.parse(from);

/**
 * Status from transcript facts only (no hook events), first true rule wins.
 * A finished turn does not mean the session waits for anything: it sets the
 * last answer time, and "unread" compares it with the last time the user looked.
 */
export function sessionStatus(
  facts: SessionFacts,
  seenAt: string | undefined,
  nowIso: string,
): StatusResult {
  const now = Date.parse(nowIso);
  if (facts.alive === false) {
    return { status: 'ended', ...(facts.lastActivityAt ? { since: facts.lastActivityAt } : {}) };
  }
  if (facts.failure) {
    return { status: 'blocked', since: facts.failure.at, detail: facts.failure.reason };
  }
  if (facts.pendingQuestion) {
    return {
      status: 'needs-you:question',
      since: facts.pendingQuestion.since,
      detail: facts.pendingQuestion.tool,
    };
  }
  if (facts.interruptedAt !== undefined) {
    return { status: 'needs-you:interrupted', since: facts.interruptedAt };
  }
  if (facts.midTurn) {
    const quiet = elapsed(facts.lastActivityAt, now);
    const toolRunning =
      facts.runningTool !== undefined &&
      elapsed(facts.runningTool.since, now) <= INTERRUPTED_AFTER_MS;
    if (quiet <= WORKING_WINDOW_MS || toolRunning) {
      return {
        status: 'working',
        ...(facts.runningTool ? { detail: facts.runningTool.tool } : {}),
      };
    }
    if (quiet > INTERRUPTED_AFTER_MS) {
      return {
        status: 'needs-you:interrupted',
        ...(facts.lastActivityAt ? { since: facts.lastActivityAt } : {}),
      };
    }
  }
  if (facts.lastAnswerAt !== undefined && (seenAt === undefined || facts.lastAnswerAt > seenAt)) {
    return { status: 'unread', since: facts.lastAnswerAt };
  }
  return { status: 'idle', ...(facts.lastAnswerAt ? { since: facts.lastAnswerAt } : {}) };
}

/** Display order: what needs the user first, then activity, then the rest. */
export const STATUS_ORDER: readonly SessionStatus[] = [
  'needs-you:question',
  'needs-you:interrupted',
  'blocked',
  'unread',
  'working',
  'idle',
  'sleeping',
  'ended',
  'archived',
];

/** Distinct shapes, so status never depends on colour alone. */
export const STATUS_GLYPH: Readonly<Record<SessionStatus, string>> = {
  'needs-you:question': '?',
  'needs-you:interrupted': '!',
  blocked: 'x',
  unread: '*',
  working: '>',
  idle: '-',
  ended: '.',
  sleeping: 'z',
  archived: '#',
};
