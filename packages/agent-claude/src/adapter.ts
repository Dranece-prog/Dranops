import { promises as fsp } from 'node:fs';
import type {
  AgentAdapter,
  Environment,
  ProcessTable,
  SessionFacts,
  SnapshotOptions,
} from '@dranops/core';

import {
  findTranscript,
  latestSubagentWrite,
  readLiveSessions,
  recentTranscripts,
} from './discovery.js';
import { readAppended } from './line-reader.js';
import {
  applyRecords,
  EMPTY_TRANSCRIPT,
  isMidTurn,
  isDelegating,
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

  /**
   * `homes` may be a function: the folders to scan change as WSL distributions
   * start and stop, so it is asked again at each snapshot.
   */
  constructor(
    private readonly homes: readonly AgentHome[] | (() => Promise<readonly AgentHome[]>),
  ) {}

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
    pids: readonly number[] = [],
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
      ...(pids.length > 0 ? { pids } : {}),
      midTurn: isMidTurn(state),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(state.title !== undefined ? { title: state.title } : {}),
      ...(state.gitBranch !== undefined ? { gitBranch: state.gitBranch } : {}),
      ...(question ? { pendingQuestion: question } : {}),
      ...(running ? { runningTool: running } : {}),
      ...(isDelegating(state) ? { delegating: true } : {}),
      ...(state.interruptedAt !== undefined ? { interruptedAt: state.interruptedAt } : {}),
      ...(state.failure ? { failure: state.failure } : {}),
      ...(activity !== undefined ? { lastActivityAt: activity } : {}),
      ...(state.lastTurnEndAt !== undefined ? { lastAnswerAt: state.lastTurnEndAt } : {}),
      ...(state.lastAnswer !== undefined ? { lastAnswer: state.lastAnswer } : {}),
      ...(state.continuedIn !== undefined ? { continuedIn: state.continuedIn } : {}),
    };
  }

  async snapshot(options: SnapshotOptions = {}): Promise<SessionFacts[]> {
    const result: SessionFacts[] = [];
    const homes = typeof this.homes === 'function' ? await this.homes() : this.homes;
    for (const home of homes) {
      const seen = new Set<string>();
      // A conversation resumed in a second terminal while the first is still open
      // has two session files: report it once, alive if any of its processes is.
      const declared = await readLiveSessions(home.dir);
      // One check for the whole environment: in WSL each call starts wsl.exe.
      const states = await home.processes.check(declared);
      const byId = new Map<
        string,
        { cwd: string; states: (boolean | 'unknown')[]; pids: number[] }
      >();
      declared.forEach((live, i) => {
        const entry = byId.get(live.sessionId) ?? { cwd: live.cwd, states: [], pids: [] };
        const state = states[i] ?? 'unknown';
        entry.states.push(state);
        if (state === true) entry.pids.push(live.pid);
        byId.set(live.sessionId, entry);
      });
      const since = options.endedSince === undefined ? undefined : Date.parse(options.endedSince);
      for (const [sessionId, entry] of byId) {
        seen.add(sessionId);
        const alive = entry.states.includes(true)
          ? true
          : entry.states.includes('unknown')
            ? 'unknown'
            : false;
        const file = await findTranscript(home.dir, sessionId, entry.cwd);
        // The agent CLI leaves session files behind when it is killed (or its WSL
        // distribution stops): a dead one is an ended session, shown only if recent.
        if (alive === false) {
          const mtimeMs = file ? (await fsp.stat(file).catch(() => undefined))?.mtimeMs : undefined;
          if (since === undefined || mtimeMs === undefined || mtimeMs < since) continue;
        }
        result.push(await this.facts(home, sessionId, file, alive, entry.cwd, entry.pids));
      }
      if (since !== undefined) {
        for (const t of await recentTranscripts(home.dir, since)) {
          if (seen.has(t.sessionId)) continue;
          result.push(await this.facts(home, t.sessionId, t.file, false));
        }
      }
      // Sessions asked for by id are reported however old they are.
      for (const sessionId of options.include ?? []) {
        if (result.some((f) => f.sessionId === sessionId)) continue;
        const file = await findTranscript(home.dir, sessionId);
        if (file) result.push(await this.facts(home, sessionId, file, false));
      }
    }
    return result;
  }
}
