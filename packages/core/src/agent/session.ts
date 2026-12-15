import type { Environment } from '../domain/environment.js';

/**
 * What an agent adapter knows about one session, in neutral terms. Everything
 * downstream (status, display) reads this and never the agent CLI's own files.
 * Times are ISO-8601 strings.
 */
export interface SessionFacts {
  readonly sessionId: string;
  readonly environment: Environment;
  /** Working directory as the agent CLI recorded it. */
  readonly cwd?: string;
  readonly title?: string;
  readonly gitBranch?: string;
  /** Whether the session's process is running; `unknown` when it cannot be checked. */
  readonly alive: boolean | 'unknown';
  /** The ids of its live processes, on its side: what they started may serve a port. */
  readonly pids?: readonly number[];
  /** A prompt was submitted and the turn it started has not ended. */
  readonly midTurn: boolean;
  /** The agent called a tool that asks the user something and has no answer yet. */
  readonly pendingQuestion?: { readonly tool: string; readonly since: string };
  /** The oldest tool call still running (not a question), e.g. a long build. */
  readonly runningTool?: { readonly tool: string; readonly since: string };
  /** A sub-agent works for the session: an open tool call handed work to one. */
  readonly delegating?: boolean;
  /** The user stopped the turn and has not sent anything since. */
  readonly interruptedAt?: string;
  /** The last turn failed (API error, lost connection) and nothing happened since. */
  readonly failure?: { readonly reason: string; readonly at: string };
  /** Latest write by the session or one of its sub-agents. */
  readonly lastActivityAt?: string;
  /** End of the latest completed turn. */
  readonly lastAnswerAt?: string;
  /** Text of the latest answer, when the transcript holds one. */
  readonly lastAnswer?: string;
  /** The conversation moved to another session id. */
  readonly continuedIn?: string;
}
