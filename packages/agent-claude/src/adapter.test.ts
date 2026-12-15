import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HOST, type ProcessTable } from '@dranops/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ClaudeAdapter } from './adapter.js';
import { findTranscript, projectFolderName, readLiveSessions } from './discovery.js';

const CWD = 'C:\\work\\project-a';
const ID_LIVE = '00000000-0000-4000-8000-000000000001';
const ID_OLD = '00000000-0000-4000-8000-0000000000aa';

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'dranops-home-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function fixture(name: string): string {
  return fileURLToPath(new URL(`../fixtures/${name}.jsonl`, import.meta.url));
}

function transcript(folder: string, id: string, source: string): string {
  const dir = path.join(home, 'projects', folder);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  copyFileSync(fixture(source), file);
  // Copying keeps the fixture's own date on Windows: make it a fresh write.
  const now = new Date();
  utimesSync(file, now, now);
  return file;
}

function liveSession(pid: number, id: string, cwd = CWD, procStart?: string): void {
  mkdirSync(path.join(home, 'sessions'), { recursive: true });
  writeFileSync(
    path.join(home, 'sessions', `${String(pid)}.json`),
    JSON.stringify({ pid, sessionId: id, cwd, procStart, kind: 'interactive', status: 'busy' }),
  );
}

/** Fake table: `alive` pids exist; `starts` gives the real start time of some of them. */
const processes = (alive: number[], starts: Record<number, bigint> = {}): ProcessTable => ({
  check: (refs) =>
    Promise.resolve(
      refs.map(
        (r) =>
          alive.includes(r.pid) &&
          (r.start === undefined || starts[r.pid] === undefined || starts[r.pid] === r.start),
      ),
    ),
});

const recently = (): string => new Date(Date.now() - 3600_000).toISOString();

describe('discovery', () => {
  it('derives the folder name like the agent CLI', () => {
    expect(projectFolderName('C:\\work\\project-a')).toBe('C--work-project-a');
    expect(projectFolderName('\\\\wsl.localhost\\Ubuntu\\home\\user')).toBe(
      '--wsl-localhost-Ubuntu-home-user',
    );
  });

  it('skips unreadable session files', async () => {
    liveSession(10, ID_LIVE);
    writeFileSync(path.join(home, 'sessions', '11.json'), '{ half');
    writeFileSync(path.join(home, 'sessions', '12.json'), JSON.stringify({ pid: 'x' }));
    await expect(readLiveSessions(home)).resolves.toEqual([
      { pid: 10, sessionId: ID_LIVE, cwd: CWD },
    ]);
  });

  it('reads the declared start time, written as digits', async () => {
    // A Windows creation time does not fit a double: it must stay exact.
    liveSession(10, ID_LIVE, CWD, '134414600665704734');
    await expect(readLiveSessions(home)).resolves.toMatchObject([
      { pid: 10, start: 134414600665704734n },
    ]);
  });

  it('finds a transcript whose folder does not match the cwd', async () => {
    const file = transcript('some-other-folder', ID_LIVE, 'finished');
    await expect(findTranscript(home, ID_LIVE, CWD)).resolves.toBe(file);
  });

  it('reads a missing agent folder as no sessions', async () => {
    await expect(readLiveSessions(path.join(home, 'absent'))).resolves.toEqual([]);
  });
});

describe('ClaudeAdapter', () => {
  it('reports a live session with its facts', async () => {
    liveSession(10, ID_LIVE);
    transcript(projectFolderName(CWD), ID_LIVE, 'question');
    const adapter = new ClaudeAdapter([
      { environment: HOST, dir: home, processes: processes([10]) },
    ]);
    const [facts] = await adapter.snapshot();
    expect(facts).toMatchObject({
      sessionId: ID_LIVE,
      environment: HOST,
      alive: true,
      cwd: CWD,
      midTurn: true,
      pendingQuestion: { tool: 'AskUserQuestion', since: '2026-01-01T11:00:04.000Z' },
    });
  });

  it('treats a session file left by a dead process as an ended session', async () => {
    liveSession(10, ID_LIVE);
    transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    const adapter = new ClaudeAdapter([{ environment: HOST, dir: home, processes: processes([]) }]);
    await expect(adapter.snapshot()).resolves.toEqual([]);
    await expect(adapter.snapshot({ endedSince: recently() })).resolves.toMatchObject([
      { sessionId: ID_LIVE, alive: false },
    ]);
  });

  it('skips an old leftover session file without reading its transcript', async () => {
    // Seen in a WSL distribution: files from months ago, left when the distribution stopped.
    liveSession(10, ID_LIVE);
    const file = transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    const old = new Date('2026-01-01T10:00:00Z');
    utimesSync(file, old, old);
    const adapter = new ClaudeAdapter([{ environment: HOST, dir: home, processes: processes([]) }]);
    await expect(adapter.snapshot({ endedSince: recently() })).resolves.toEqual([]);
  });

  it('does not take a process that reused the pid for the session', async () => {
    liveSession(10, ID_LIVE, CWD, '36623');
    transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    const reused = processes([10], { 10: 99999n });
    const adapter = new ClaudeAdapter([{ environment: HOST, dir: home, processes: reused }]);
    await expect(adapter.snapshot()).resolves.toEqual([]);
    const same = processes([10], { 10: 36623n });
    const again = new ClaudeAdapter([{ environment: HOST, dir: home, processes: same }]);
    await expect(again.snapshot()).resolves.toMatchObject([{ alive: true }]);
  });

  it('picks up appended records on the next snapshot', async () => {
    liveSession(10, ID_LIVE);
    const file = transcript(projectFolderName(CWD), ID_LIVE, 'question');
    const adapter = new ClaudeAdapter([
      { environment: HOST, dir: home, processes: processes([10]) },
    ]);
    expect((await adapter.snapshot())[0]?.pendingQuestion).toBeDefined();
    appendFileSync(file, readFileText('question-answered'));
    expect((await adapter.snapshot())[0]?.pendingQuestion).toBeUndefined();
  });

  it('counts sub-agent writes as activity of the session', async () => {
    liveSession(10, ID_LIVE);
    const file = transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    const old = new Date('2026-01-01T10:00:00Z');
    utimesSync(file, old, old);
    const sub = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
    mkdirSync(sub, { recursive: true });
    const subFile = path.join(sub, 'agent-x.jsonl');
    writeFileSync(subFile, '{}\n');
    const recent = new Date('2026-01-01T12:00:00Z');
    utimesSync(subFile, recent, recent);
    const adapter = new ClaudeAdapter([
      { environment: HOST, dir: home, processes: processes([10]) },
    ]);
    await expect(adapter.snapshot()).resolves.toMatchObject([
      { lastActivityAt: '2026-01-01T12:00:00.000Z' },
    ]);
  });

  it('reports a session asked for by id even when it ended long ago', async () => {
    const file = transcript(projectFolderName(CWD), ID_OLD, 'finished');
    const old = new Date('2026-01-01T10:00:00Z');
    utimesSync(file, old, old);
    const adapter = new ClaudeAdapter([{ environment: HOST, dir: home, processes: processes([]) }]);
    await expect(adapter.snapshot()).resolves.toEqual([]);
    await expect(adapter.snapshot({ include: [ID_OLD, ID_LIVE] })).resolves.toMatchObject([
      { sessionId: ID_OLD, alive: false },
    ]);
  });

  it('reports a conversation held by two live processes once, alive if either is', async () => {
    // Seen on a real machine: a conversation resumed in a second terminal while the
    // first one is still open gives two session files with the same session id.
    liveSession(10, ID_LIVE);
    liveSession(11, ID_LIVE);
    transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    const adapter = new ClaudeAdapter([
      { environment: HOST, dir: home, processes: processes([11]) },
    ]);
    const facts = await adapter.snapshot();
    expect(facts.map((f) => [f.sessionId, f.alive])).toEqual([[ID_LIVE, true]]);
    // Its live process, whose children may serve a port.
    expect(facts[0]?.pids).toEqual([11]);
  });

  it('adds recently ended sessions only when asked', async () => {
    liveSession(10, ID_LIVE);
    transcript(projectFolderName(CWD), ID_LIVE, 'finished');
    transcript(projectFolderName(CWD), ID_OLD, 'moved');
    const adapter = new ClaudeAdapter([
      { environment: HOST, dir: home, processes: processes([10]) },
    ]);
    expect((await adapter.snapshot()).map((f) => f.sessionId)).toEqual([ID_LIVE]);
    const all = await adapter.snapshot({ endedSince: '2000-01-01T00:00:00Z' });
    expect(all.map((f) => [f.sessionId, f.alive])).toEqual([
      [ID_LIVE, true],
      [ID_OLD, false],
    ]);
    expect(all[1]?.continuedIn).toBe('00000000-0000-4000-8000-000000000002');
  });
});

function readFileText(name: string): string {
  return readFileSync(fixture(name), 'utf8');
}
