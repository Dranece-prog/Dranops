import { promises as fsp } from 'node:fs';
import path from 'node:path';

/** One live session as the agent CLI declares it in its sessions folder. */
export interface LiveSessionFile {
  readonly pid: number;
  readonly sessionId: string;
  readonly cwd: string;
  /** Process start time as declared, to tell the process from a later one reusing its pid. */
  readonly start?: bigint;
}

/** Folder name the agent CLI uses for a working directory: non-alphanumerics become `-`. */
export function projectFolderName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

async function entries(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function parseLiveSession(text: string): LiveSessionFile | undefined {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const { pid, sessionId, cwd, procStart } = value;
    if (Number.isInteger(pid) && typeof sessionId === 'string' && typeof cwd === 'string') {
      // Written as a string of digits (a Windows creation time does not fit a double).
      const start =
        (typeof procStart === 'string' && /^\d+$/.test(procStart)) ||
        (typeof procStart === 'number' && Number.isSafeInteger(procStart))
          ? BigInt(procStart)
          : undefined;
      return { pid: pid as number, sessionId, cwd, ...(start !== undefined ? { start } : {}) };
    }
  } catch {
    // A file being written or from another format: skipped.
  }
  return undefined;
}

/** Sessions declared in `<home>/sessions/*.json`; unreadable files are skipped. */
export async function readLiveSessions(home: string): Promise<LiveSessionFile[]> {
  const dir = path.join(home, 'sessions');
  const found: LiveSessionFile[] = [];
  for (const entry of await entries(dir)) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const text = await fsp.readFile(path.join(dir, entry.name), 'utf8').catch(() => '');
    const session = parseLiveSession(text);
    if (session) found.push(session);
  }
  return found;
}

/**
 * Transcript of a session: first where its cwd says, then in any project folder
 * (the folder name does not always match the recorded cwd).
 */
export async function findTranscript(
  home: string,
  sessionId: string,
  cwd?: string,
): Promise<string | undefined> {
  const projects = path.join(home, 'projects');
  const name = `${sessionId}.jsonl`;
  if (cwd !== undefined) {
    const direct = path.join(projects, projectFolderName(cwd), name);
    if (await fsp.stat(direct).catch(() => undefined)) return direct;
  }
  for (const folder of await entries(projects)) {
    if (!folder.isDirectory()) continue;
    const candidate = path.join(projects, folder.name, name);
    if (await fsp.stat(candidate).catch(() => undefined)) return candidate;
  }
  return undefined;
}

export interface TranscriptFile {
  readonly sessionId: string;
  readonly file: string;
  readonly mtimeMs: number;
}

/** Top-level transcripts (not sub-agent ones) modified at or after `sinceMs`. */
export async function recentTranscripts(home: string, sinceMs: number): Promise<TranscriptFile[]> {
  const projects = path.join(home, 'projects');
  const found: TranscriptFile[] = [];
  for (const folder of await entries(projects)) {
    if (!folder.isDirectory()) continue;
    for (const entry of await entries(path.join(projects, folder.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const file = path.join(projects, folder.name, entry.name);
      const stat = await fsp.stat(file).catch(() => undefined);
      if (stat && stat.mtimeMs >= sinceMs) {
        found.push({
          sessionId: entry.name.slice(0, -'.jsonl'.length),
          file,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  }
  return found;
}

/** Latest write among a session's sub-agent transcripts (`<session>/subagents/*.jsonl`). */
export async function latestSubagentWrite(transcript: string): Promise<number | undefined> {
  const dir = path.join(transcript.slice(0, -'.jsonl'.length), 'subagents');
  let latest: number | undefined;
  for (const entry of await entries(dir)) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const stat = await fsp.stat(path.join(dir, entry.name)).catch(() => undefined);
    if (stat) latest = Math.max(latest ?? 0, stat.mtimeMs);
  }
  return latest;
}
