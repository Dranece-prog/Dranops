// Folds transcript records of the agent CLI into the facts Dranops needs. Pure and
// incremental: the state after records A then B equals the state after A + B.

/** Tools whose call is itself a question to the user. */
export const QUESTION_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'ExitPlanMode']);
/** Tools that hand work to a sub-agent (the second is an older name of the first). */
export const DELEGATION_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

export interface TranscriptState {
  readonly cwd?: string;
  readonly title?: string;
  /** A title the user set wins over generated ones. */
  readonly titleSetByUser?: boolean;
  readonly gitBranch?: string;
  readonly lastRecordAt?: string;
  readonly lastPromptAt?: string;
  readonly lastTurnEndAt?: string;
  /** Tool calls without a result yet, by tool-use id. */
  readonly openTools: Readonly<Record<string, { readonly name: string; readonly at: string }>>;
  readonly failure?: { readonly reason: string; readonly at: string };
  readonly continuedIn?: string;
  readonly compactions: number;
  /** The user stopped the current turn; cleared by their next prompt. */
  readonly interruptedAt?: string;
  /** Text of the latest answer of the session itself (its end, when long). */
  readonly lastAnswer?: string;
  /** Sub-agents launched in the background that have not reported yet, by id. */
  readonly backgroundAgents?: Readonly<Record<string, string>>;
}

/** Longest answer text kept: enough for a detail view, bounded in memory. */
export const LAST_ANSWER_MAX = 4000;

export const EMPTY_TRANSCRIPT: TranscriptState = { openTools: {}, compactions: 0 };

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function contentItems(record: Json): Json[] {
  const message = record.message;
  if (!isObject(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isObject);
}

/** The later of two ISO times: records are not always written in time order. */
function later(current: string | undefined, at: string): string {
  return current !== undefined && current > at ? current : at;
}

/**
 * A user record typed by a person, as opposed to a tool result, injected meta
 * text, or the summary written after a compaction (dated earlier than it is).
 */
function isPrompt(record: Json): boolean {
  if (record.isMeta === true || record.isSidechain === true) return false;
  if (record.isCompactSummary === true || record.isVisibleInTranscriptOnly === true) return false;
  const message = record.message;
  if (!isObject(message)) return false;
  if (typeof message.content === 'string') return true;
  return contentItems(record).some((item) => item.type === 'text');
}

/**
 * What a command the agent CLI answers itself (`/compact`, `/model`) writes
 * when it is done: an ordinary user record, with no turn end after it.
 */
function isCommandOutput(record: Json): boolean {
  if (record.isSidechain === true) return false;
  const message = record.message;
  if (!isObject(message)) return false;
  const content = message.content;
  const first = typeof content === 'string' ? content : str(contentItems(record)[0]?.text);
  return (
    first?.startsWith('<local-command-stdout>') === true ||
    first?.startsWith('<local-command-stderr>') === true
  );
}

/** The record the agent CLI writes when the user stops a turn (Escape). */
function isInterruption(record: Json): boolean {
  if (record.isSidechain === true) return false;
  return contentItems(record).some(
    (item) => str(item.text)?.startsWith('[Request interrupted by user') === true,
  );
}

function withoutInterruption(state: TranscriptState): TranscriptState {
  if (state.interruptedAt === undefined) return state;
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => key !== 'interruptedAt'),
  ) as unknown as TranscriptState;
}

function withoutFailure(state: TranscriptState): TranscriptState {
  if (state.failure === undefined) return state;
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => key !== 'failure'),
  ) as unknown as TranscriptState;
}

function withoutTools(
  openTools: TranscriptState['openTools'],
  ids: ReadonlySet<string>,
): TranscriptState['openTools'] {
  return Object.fromEntries(Object.entries(openTools).filter(([id]) => !ids.has(id)));
}

/** A sub-agent the record launched in the background: its delegation call answered at once. */
function launchedAgent(record: Json): string | undefined {
  const result = record.toolUseResult;
  if (!isObject(result) || result.status !== 'async_launched') return undefined;
  return str(result.agentId);
}

/**
 * The sub-agent a record says is done: it handed its report back, or its task
 * ended. A task that stopped only to wait for work of its own is not done: the
 * agent CLI says its result "may be interim", and notifies again later.
 */
function finishedAgent(record: Json): string | undefined {
  const origin = record.origin;
  if (!isObject(origin)) return undefined;
  if (origin.kind === 'peer' && origin.handback === true) return str(origin.from);
  if (origin.kind !== 'task-notification') return undefined;
  const message = record.message;
  const content = isObject(message) ? message.content : undefined;
  const text =
    typeof content === 'string'
      ? content
      : contentItems(record)
          .map((item) => str(item.text) ?? '')
          .join('\n');
  if (text.includes('may be interim')) return undefined;
  return /<task-id>([^<]+)<\/task-id>/.exec(text)?.[1];
}

function withAgents(
  state: TranscriptState,
  launched: string | undefined,
  finished: string | undefined,
  at: string | undefined,
): TranscriptState {
  if (launched === undefined && finished === undefined) return state;
  const agents = { ...state.backgroundAgents };
  if (launched !== undefined) agents[launched] = at ?? '';
  const left = Object.fromEntries(Object.entries(agents).filter(([id]) => id !== finished));
  return { ...state, backgroundAgents: left };
}

export function applyRecord(state: TranscriptState, record: unknown): TranscriptState {
  if (!isObject(record)) return state;
  const at = str(record.timestamp);
  const cwd = str(record.cwd);
  const gitBranch = str(record.gitBranch);
  let next: TranscriptState = {
    ...state,
    ...(cwd ? { cwd } : {}),
    ...(gitBranch ? { gitBranch } : {}),
    ...(at ? { lastRecordAt: later(state.lastRecordAt, at) } : {}),
  };

  switch (record.type) {
    case 'ai-title': {
      const title = str(record.aiTitle);
      return title && next.titleSetByUser !== true ? { ...next, title } : next;
    }
    case 'custom-title': {
      const title = str(record.customTitle);
      return title ? { ...next, title, titleSetByUser: true } : next;
    }
    case 'continued-in': {
      const target = str(record.continuedInSessionId);
      return target ? { ...next, continuedIn: target } : next;
    }
    case 'system':
      if (record.subtype === 'turn_duration' && at) {
        return { ...next, lastTurnEndAt: later(next.lastTurnEndAt, at) };
      }
      if (record.subtype === 'compact_boundary')
        return { ...next, compactions: next.compactions + 1 };
      return next;
    case 'user': {
      const answered = new Set<string>();
      for (const item of contentItems(record)) {
        const id = str(item.tool_use_id);
        if (item.type === 'tool_result' && id) answered.add(id);
      }
      next = { ...next, openTools: withoutTools(next.openTools, answered) };
      next = withAgents(next, launchedAgent(record), finishedAgent(record), at);
      // A new prompt clears an earlier failure: the user has moved on.
      if (isInterruption(record) && at) {
        // Whatever was running is abandoned with the turn.
        return { ...next, interruptedAt: at, openTools: {} };
      }
      if (isCommandOutput(record) && at) {
        // The command ended: no turn is open because of it.
        return { ...next, lastTurnEndAt: later(next.lastTurnEndAt, at) };
      }
      if (isPrompt(record) && at) {
        next = {
          ...withoutInterruption(withoutFailure(next)),
          lastPromptAt: later(next.lastPromptAt, at),
        };
      }
      return next;
    }
    case 'assistant': {
      if (record.isSidechain === true) return next;
      if (record.isApiErrorMessage === true && at) {
        return { ...next, failure: { reason: str(record.error) ?? 'api error', at } };
      }
      const openTools = { ...next.openTools };
      for (const item of contentItems(record)) {
        const id = str(item.id);
        const name = str(item.name);
        if (item.type === 'tool_use' && id && name && at) openTools[id] = { name, at };
      }
      next = { ...withoutFailure(next), openTools };
      const text = contentItems(record)
        .filter((item) => item.type === 'text')
        .map((item) => str(item.text) ?? '')
        .join('\n')
        .trim();
      if (text !== '') next = { ...next, lastAnswer: text.slice(-LAST_ANSWER_MAX) };
      const message = record.message;
      if (isObject(message) && message.stop_reason === 'end_turn' && at) {
        next = { ...next, lastTurnEndAt: later(next.lastTurnEndAt, at) };
      }
      return next;
    }
    default:
      return next;
  }
}

export function applyRecords(state: TranscriptState, records: readonly unknown[]): TranscriptState {
  return records.reduce<TranscriptState>(applyRecord, state);
}

/** A turn is open when the latest prompt is newer than the latest turn end. */
export function isMidTurn(state: TranscriptState): boolean {
  if (state.interruptedAt !== undefined || state.lastPromptAt === undefined) return false;
  return state.lastTurnEndAt === undefined || state.lastTurnEndAt < state.lastPromptAt;
}

/** The oldest open call to a tool that is not a question, if any. */
export function runningTool(
  state: TranscriptState,
): { readonly tool: string; readonly since: string } | undefined {
  const running = Object.values(state.openTools)
    .filter((t) => !QUESTION_TOOLS.has(t.name))
    .sort((a, b) => a.at.localeCompare(b.at));
  const [first] = running;
  return first ? { tool: first.name, since: first.at } : undefined;
}

/**
 * Whether a sub-agent works for the session: a delegation call has no result
 * yet, or a sub-agent launched in the background has not reported.
 */
export function isDelegating(state: TranscriptState): boolean {
  if (Object.keys(state.backgroundAgents ?? {}).length > 0) return true;
  return Object.values(state.openTools).some((t) => DELEGATION_TOOLS.has(t.name));
}

/** The oldest open call to a question tool, if any. */
export function pendingQuestion(
  state: TranscriptState,
): { readonly tool: string; readonly since: string } | undefined {
  const questions = Object.values(state.openTools)
    .filter((t) => QUESTION_TOOLS.has(t.name))
    .sort((a, b) => a.at.localeCompare(b.at));
  const [first] = questions;
  return first ? { tool: first.name, since: first.at } : undefined;
}
