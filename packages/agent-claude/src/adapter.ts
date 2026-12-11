import type { AgentAdapter, Environment, ProcessTable, SessionFacts } from '@dranops/core';

import {
  findTranscript,
  latestSubagentWrite,
  readLiveSessions,
  recentTranscripts,
  type LiveSessionFile,
} from './discovery.js';
import { readAppended } from './line-reader.js';
import {
  applyRecords,
  EMPTY_TRANSCRIPT,
  isMidTurn,
  pendingQuestion,
  runningTool,
  type TranscriptState,
} from './transcript-state.js';

/** One agent data folder to watch, with the environment its sessions run in. */
export interface AgentHome {
  readonly environment: Environment;
  /** The agent CLI's data folder, e.g. `~/.claude`. */
  readonly dir: string;
  readonly processes: ProcessTable;
}

interface Tracked {
  offset: number;
  state: TranscriptState;
  mtimeMs: number;
}

const iso = (ms: number | undefined): string | undefined =>
  ms === undefined || ms === 0 ? undefined : new Date(ms).toISOString();

const latest = (...times: (string | undefined)[]): string | undefined =>
  times
    .filter((t): t is string => t !== undefined)
    .sort()
    .at(-1);

export class ClaudeAdapter implements AgentAdapter {
  private readonly tracked = new Map<string, Tracked>();

  constructor(private readonly homes: readonly AgentHome[]) {}

  /** Bring one transcript up to date, reading only what was appended. */
  private async track(file: string): Promise<Tracked> {
    const previous = this.tracked.get(file) ?? { offset: 0, state: EMPTY_TRANSCRIPT, mtimeMs: 0 };
    const read = await readAppended(file, previous.offset);
    const base = read.reset ? EMPTY_TRANSCRIPT : previous.state;
    const next = {
      offset: read.offset,
      state: applyRecords(base, read.records),
      mtimeMs: read.mtimeMs || previous.mtimeMs,
    };
    this.tracked.set(file, next);
    return next;
  }

  private async facts(
    home: AgentHome,
    sessionId: string,
    file: string | undefined,
    alive: boolean | 'unknown',
    declaredCwd?: string,
  ): Promise<SessionFacts> {
    const tracked = file ? await this.track(file) : undefined;
    const state = tracked?.state ?? EMPTY_TRANSCRIPT;
    const subagent = file ? await latestSubagentWrite(file) : undefined;
    const question = pendingQuestion(state);
    const running = runningTool(state);
    const cwd = state.cwd ?? declaredCwd;
    const activity = latest(iso(tracked?.mtimeMs), iso(subagent), state.lastRecordAt);
    return {
      sessionId,
      environment: home.environment,
      alive,
      midTurn: isMidTurn(state),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(state.title !== undefined ? { title: state.title } : {}),
      ...(state.gitBranch !== undefined ? { gitBranch: state.gitBranch } : {}),
      ...(question ? { pendingQuestion: question } : {}),
      ...(running ? { runningTool: running } : {}),
      ...(state.failure ? { failure: state.failure } : {}),
      ...(activity !== undefined ? { lastActivityAt: activity } : {}),
      ...(state.lastTurnEndAt !== undefined ? { lastAnswerAt: state.lastTurnEndAt } : {}),
      ...(state.continuedIn !== undefined ? { continuedIn: state.continuedIn } : {}),
    };
  }

  async snapshot(options: { readonly endedSince?: string } = {}): Promise<SessionFacts[]> {
    const result: SessionFacts[] = [];
    for (const home of this.homes) {
      const seen = new Set<string>();
      // A conversation resumed in a second terminal while the first is still open
      // has two session files: report it once, alive if any of its processes is.
      const byId = new Map<string, LiveSessionFile[]>();
      for (const live of await readLiveSessions(home.dir)) {
        byId.set(live.sessionId, [...(byId.get(live.sessionId) ?? []), live]);
      }
      for (const [sessionId, files] of byId) {
        seen.add(sessionId);
        const states = await Promise.all(files.map((f) => home.processes.isAlive(f.pid)));
        const alive = states.includes(true) ? true : states.includes('unknown') ? 'unknown' : false;
        const cwd = files[0]?.cwd;
        const file = await findTranscript(home.dir, sessionId, cwd);
        result.push(await this.facts(home, sessionId, file, alive, cwd));
      }
      if (options.endedSince !== undefined) {
        const since = Date.parse(options.endedSince);
        for (const t of await recentTranscripts(home.dir, since)) {
          if (seen.has(t.sessionId)) continue;
          result.push(await this.facts(home, t.sessionId, t.file, false));
        }
      }
    }
    return result;
  }
}
