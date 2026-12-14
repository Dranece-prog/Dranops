import type { HookState } from './events.js';
import type { SessionFacts } from './session.js';

export type SessionStatus =
  | 'ended'
  | 'blocked'
  | 'needs-you:permission'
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

const latest = (...times: (string | undefined)[]): string | undefined =>
  times.reduce<string | undefined>(
    (best, t) => (t !== undefined && (best === undefined || t > best) ? t : best),
    undefined,
  );

/** A transcript write this close to a permission request belongs to it. */
const SAME_MOMENT_MS = 1000;

const since = (at: string | undefined) => (at !== undefined ? { since: at } : {});

/**
 * Status of a session, first true rule wins. Hook events, when Dranops started the
 * session, come first; the transcript is the fallback and the only source for
 * other sessions. A finished turn does not mean the session waits for anything:
 * it sets the last answer time, and "unread" compares it with the last time the
 * user looked.
 */
export function sessionStatus(
  facts: SessionFacts,
  seenAt: string | undefined,
  nowIso: string,
  hook?: HookState,
): StatusResult {
  const now = Date.parse(nowIso);
  if (facts.alive === false) return { status: 'ended', ...since(facts.lastActivityAt) };
  if (hook?.ended === true) return { status: 'ended', ...since(hook.lastEventAt) };
  if (facts.failure) {
    return { status: 'blocked', since: facts.failure.at, detail: facts.failure.reason };
  }
  const permission = hook?.permission;
  const transcriptSilent =
    permission !== undefined &&
    (facts.lastActivityAt === undefined ||
      Date.parse(facts.lastActivityAt) - Date.parse(permission.since) <= SAME_MOMENT_MS);
  // The question tool goes through the permission circuit: that wait is a question.
  const isQuestion =
    permission?.tool !== undefined && permission.tool === facts.pendingQuestion?.tool;
  if (permission !== undefined && transcriptSilent && !isQuestion) {
    return {
      status: 'needs-you:permission',
      since: permission.since,
      ...(permission.tool !== undefined ? { detail: permission.tool } : {}),
    };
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
  const hookMidTurn =
    hook?.lastWorkAt !== undefined &&
    (hook.lastStopAt === undefined || hook.lastWorkAt > hook.lastStopAt);
  if (facts.midTurn || hookMidTurn) {
    const lastSign = latest(facts.lastActivityAt, hook?.lastEventAt);
    const quiet = elapsed(lastSign, now);
    const tool = hook?.runningTool ?? facts.runningTool;
    const toolRunning = tool !== undefined && elapsed(tool.since, now) <= INTERRUPTED_AFTER_MS;
    // A delegation lasts as long as its sub-agent works, and the sub-agent's
    // writes count as the session's: it is working until they too stop.
    const subAgentWorking = facts.delegating === true && quiet <= INTERRUPTED_AFTER_MS;
    if (quiet <= WORKING_WINDOW_MS || toolRunning || subAgentWorking) {
      return { status: 'working', ...(tool ? { detail: tool.tool } : {}) };
    }
    if (quiet > INTERRUPTED_AFTER_MS) {
      return {
        status: 'needs-you:interrupted',
        ...since(hookMidTurn ? hook.lastWorkAt : lastSign),
      };
    }
  }
  // A sub-agent launched in the background works on after the turn ended;
  // the session waits for its report, and its writes count as the session's.
  if (facts.delegating === true) {
    const quiet = elapsed(latest(facts.lastActivityAt, hook?.lastEventAt), now);
    if (quiet <= INTERRUPTED_AFTER_MS) return { status: 'working' };
  }
  const answer = latest(facts.lastAnswerAt, hook?.lastStopAt);
  const background = hook?.background ?? 0;
  const detail =
    background > 0
      ? { detail: `${String(background)} background task${background > 1 ? 's' : ''}` }
      : {};
  if (answer !== undefined && (seenAt === undefined || answer > seenAt)) {
    return { status: 'unread', since: answer, ...detail };
  }
  return { status: 'idle', ...since(answer), ...detail };
}

/** Display order: what needs the user first, then activity, then the rest. */
export const STATUS_ORDER: readonly SessionStatus[] = [
  'needs-you:permission',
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
  'needs-you:permission': 'p',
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
