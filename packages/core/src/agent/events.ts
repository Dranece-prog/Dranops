/** One line written by the hook script. */
export interface HookEvent {
  readonly event: string;
  readonly ts: string;
  readonly tool?: string;
  readonly toolUseId?: string;
  readonly promptId?: string;
  readonly notification?: string;
  readonly background?: number;
  readonly reason?: string;
  /** The Dranops instance the session belongs to, when it was started by Dranops. */
  readonly instance?: string;
}

const optionalText = (v: unknown): v is string | undefined =>
  v === undefined || typeof v === 'string';

function parseEvent(line: string): HookEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const e = value as Record<string, unknown>;
  if (typeof e.event !== 'string' || typeof e.ts !== 'string') return undefined;
  const texts = [e.tool, e.toolUseId, e.promptId, e.notification, e.reason, e.instance];
  if (!texts.every(optionalText)) return undefined;
  return value as HookEvent;
}

/**
 * Events of a session file. A missing or empty file gives none; a line being
 * written, or garbled by another process, is skipped.
 */
export function parseEvents(text: string): HookEvent[] {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? undefined : parseEvent(line)))
    .filter((e): e is HookEvent => e !== undefined);
}

/** What the events of a session say, whatever order they were written in. */
export interface HookState {
  readonly lastEventAt?: string;
  /** Newest prompt or tool event: proof of work. */
  readonly lastWorkAt?: string;
  /** Newest end of turn. */
  readonly lastStopAt?: string;
  /** A permission is being asked and nothing has happened since. */
  readonly permission?: { readonly tool?: string; readonly since: string };
  /** The tool running now, from its start to its result. */
  readonly runningTool?: { readonly tool: string; readonly since: string };
  /** True when the newest session event is its end. */
  readonly ended: boolean;
  /** Background tasks still running at the last end of turn. */
  readonly background: number;
}

const WORK = new Set(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure']);
const RESULT = new Set(['PostToolUse', 'PostToolUseFailure']);

const newest = (events: readonly HookEvent[]): HookEvent | undefined => events.at(-1);

export function hookState(events: readonly HookEvent[]): HookState {
  // Background hooks can finish out of order: order by the time each was written.
  const ordered = [...events].sort((a, b) => a.ts.localeCompare(b.ts));
  const lastStop = newest(ordered.filter((e) => e.event === 'Stop'));
  const lastWork = newest(ordered.filter((e) => WORK.has(e.event)));
  const lastSession = newest(
    ordered.filter(
      (e) => e.event === 'SessionStart' || e.event === 'SessionEnd' || WORK.has(e.event),
    ),
  );

  const finished = new Set(ordered.filter((e) => RESULT.has(e.event)).map((e) => e.toolUseId));
  const open = ordered.filter(
    (e) =>
      e.event === 'PreToolUse' &&
      !finished.has(e.toolUseId) &&
      (lastStop === undefined || e.ts > lastStop.ts),
  );
  const [running] = open;

  // A permission request stands until a result, another prompt or the turn's end.
  const asked = newest(
    ordered.filter(
      (e) =>
        e.event === 'PermissionRequest' ||
        (e.event === 'Notification' && e.notification === 'permission_prompt'),
    ),
  );
  const answered =
    asked !== undefined &&
    ordered.some(
      (e) =>
        e.ts > asked.ts &&
        (RESULT.has(e.event) ||
          e.event === 'UserPromptSubmit' ||
          e.event === 'Stop' ||
          e.event === 'SessionEnd'),
    );
  const request =
    asked?.event === 'PermissionRequest'
      ? asked
      : newest(
          ordered.filter((e) => e.event === 'PermissionRequest' && e.promptId === asked?.promptId),
        );
  const permission =
    asked !== undefined && !answered
      ? {
          ...(request?.tool !== undefined ? { tool: request.tool } : {}),
          since: request && request.ts < asked.ts ? request.ts : asked.ts,
        }
      : undefined;

  const last = newest(ordered);
  return {
    ...(last ? { lastEventAt: last.ts } : {}),
    ...(lastWork ? { lastWorkAt: lastWork.ts } : {}),
    ...(lastStop ? { lastStopAt: lastStop.ts } : {}),
    ...(permission ? { permission } : {}),
    ...(running?.tool !== undefined
      ? { runningTool: { tool: running.tool, since: running.ts } }
      : {}),
    ended: lastSession?.event === 'SessionEnd',
    background: lastStop?.background ?? 0,
  };
}
