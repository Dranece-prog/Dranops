import { parseArgs } from 'node:util';

import {
  ALERT_DELAY_MS,
  followMoves,
  nextAlerts,
  type AlertMemory,
  hookState,
  type HookState,
  instancesSpec,
  markSeen,
  matchSessions,
  projectsSpec,
  seenSpec,
  sessionRows,
  STATUS_GLYPH,
  type SessionRow,
  type StatusFile,
  type StatusResult,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, UsageError, type Context } from '../context.js';
import { json, table } from '../format.js';

export const SESSIONS_USAGE = [
  'dranops sessions [--all] [--json] [--watch]',
  'dranops seen <session-id-prefix>|--all',
  'dranops watch [--bell]',
];

const DAY_MS = 24 * 3600 * 1000;

/** Short age: 45s, 12m, 3h, 2d. */
export function formatAge(since: string | undefined, now: string): string {
  if (since === undefined) return '';
  const seconds = Math.max(0, Math.round((Date.parse(now) - Date.parse(since)) / 1000));
  if (seconds < 60) return `${String(seconds)}s`;
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))}m`;
  if (seconds < 86400) return `${String(Math.floor(seconds / 3600))}h`;
  return `${String(Math.floor(seconds / 86400))}d`;
}

function statusText(status: StatusResult): string {
  const word = status.status.replace('needs-you:', '');
  const text = status.detail ? `${word} ${status.detail}` : word;
  return `${STATUS_GLYPH[status.status]} ${text}`;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function renderRows(rows: readonly SessionRow[], now: string): string[] {
  if (rows.length === 0) return ['No agent sessions.'];
  // Instance and ticket columns appear once Dranops has started something.
  const withInstances = rows.some((r) => r.instance);
  const mine = (r: SessionRow): string[] =>
    withInstances ? [r.instance?.id.slice(0, 8) ?? '', r.instance?.ticket?.id ?? ''] : [];
  // The branch of the instance's main folder, once one is known.
  const branchOf = (r: SessionRow): string => r.instance?.folders?.[0]?.branch ?? '';
  const withBranches = rows.some((r) => branchOf(r) !== '');
  const withFigures = rows.some((r) => r.figures !== undefined);
  const cost = (r: SessionRow): string => {
    const usd = r.figures?.costUsd;
    if (usd === undefined) return '';
    return usd > 0 && usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`;
  };
  const context = (r: SessionRow): string =>
    r.figures?.contextPercent === undefined
      ? ''
      : `${String(Math.round(r.figures.contextPercent))}%`;
  return table(
    [
      'STATUS',
      'PROJECT',
      ...(withInstances ? ['INSTANCE', 'TICKET'] : []),
      ...(withBranches ? ['BRANCH'] : []),
      ...(withFigures ? ['COST', 'CTX'] : []),
      'AGE',
      'SESSION',
      'TITLE',
    ],
    rows.map((r) => [
      statusText(r.status),
      r.project?.key ?? '',
      ...mine(r),
      ...(withBranches ? [truncate(branchOf(r), 30)] : []),
      ...(withFigures ? [cost(r), context(r)] : []),
      formatAge(r.status.since, now),
      r.facts.sessionId.slice(0, 8),
      truncate(r.facts.title ?? '', 60),
    ]),
  );
}

/**
 * One line per distribution holding registered projects that is not running:
 * sessions of an agent CLI inside it cannot be seen (it is never started).
 */
async function stoppedDistros(ctx: Context): Promise<string[]> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const wanted = new Map<string, string>();
  for (const p of projects) {
    if (p.environment.kind === 'wsl')
      wanted.set(p.environment.distro.toLowerCase(), p.environment.distro);
  }
  if (wanted.size === 0) return [];
  const running = new Set((await ctx.runningDistros()).map((d) => d.toLowerCase()));
  return [...wanted]
    .filter(([lower]) => !running.has(lower))
    .map(
      ([, name]) =>
        `WSL distribution ${name} is stopped: sessions running inside it are not shown.`,
    );
}

async function screen(ctx: Context, all: boolean): Promise<string[]> {
  const lines = renderRows(await rowsNow(ctx, all), ctx.now());
  const notes = await stoppedDistros(ctx);
  return notes.length > 0 ? [...lines, '', ...notes] : lines;
}

export async function rowsNow(ctx: Context, all: boolean): Promise<SessionRow[]> {
  const now = ctx.now();
  const stored = await loadOrFail(ctx.store, instancesSpec);
  const wanted = stored.filter((i) => all || i.state !== 'archived').flatMap((i) => i.sessionIds);
  const facts = await ctx.agent.snapshot({
    include: wanted,
    ...(all ? { endedSince: new Date(Date.parse(now) - DAY_MS).toISOString() } : {}),
  });
  const moved = stored.some((i) => followMoves(i, facts, now) !== i);
  const instances = moved
    ? await updateOrFail(ctx.store, instancesSpec, (fresh) =>
        fresh.map((i) => followMoves(i, facts, now)),
      )
    : stored;
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const seen = await loadOrFail(ctx.store, seenSpec);
  const hooks = new Map<string, HookState>();
  const figures = new Map<string, StatusFile>();
  for (const f of facts) {
    const events = await ctx.hooks.events(f.sessionId);
    if (events.length > 0) hooks.set(f.sessionId, hookState(events));
    const status = await ctx.hooks.status(f.sessionId);
    if (status) figures.set(f.sessionId, status);
  }
  return sessionRows(facts, projects, seen, now, ctx.rules, instances, hooks, figures).filter(
    (r) => {
      if (all) return true;
      // Instances stay listed once closed; other sessions leave the list.
      if (r.status.status === 'archived') return false;
      return r.status.status !== 'ended' || r.instance !== undefined;
    },
  );
}

export async function sessionsCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      watch: { type: 'boolean', default: false },
    },
  });
  if (values.json && values.watch) throw new UsageError('--json and --watch do not go together');
  await ctx.hooks.cleanup();
  if (values.json) {
    const rows = await rowsNow(ctx, values.all);
    ctx.io.out(
      json(
        rows.map((r) => ({
          ...r.facts,
          status: r.status.status,
          since: r.status.since,
          detail: r.status.detail,
          project: r.project?.key,
          instance: r.instance?.id,
          instanceState: r.instance?.state,
          ticket: r.instance?.ticket?.id,
          costUsd: r.figures?.costUsd,
          contextPercent: r.figures?.contextPercent,
        })),
      ),
    );
    return;
  }
  if (!values.watch) {
    for (const line of await screen(ctx, values.all)) ctx.io.out(line);
    return;
  }
  // Redraw in place: cursor home, each line cleared to its end, rest of screen cleared.
  ctx.io.out('\x1b[2J');
  while (!ctx.stopRequested()) {
    const lines = await screen(ctx, values.all);
    // Each screen line is its own entry, so each one gets cleared.
    const frame = [...lines, '', 'Refreshing every 2 s — Ctrl+C to stop.'];
    ctx.io.out(`\x1b[H${frame.map((l) => `${l}\x1b[K`).join('\n')}\x1b[J`);
    await ctx.sleep(2000);
  }
}

export async function seenCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { all: { type: 'boolean', default: false } },
  });
  const facts = await ctx.agent.snapshot();
  let ids: string[];
  if (values.all) {
    ids = facts.map((f) => f.sessionId);
  } else {
    const [prefix] = positionals;
    if (prefix === undefined) throw new UsageError('seen needs a session id prefix or --all');
    const matches = matchSessions(facts, prefix);
    if (matches.length === 0)
      throw new CommandError(
        `No live session starts with "${prefix}" (give at least 4 characters).`,
      );
    if (matches.length > 1)
      throw new CommandError(
        `"${prefix}" matches ${String(matches.length)} sessions; give more characters.`,
      );
    ids = matches.map((f) => f.sessionId);
  }
  await updateOrFail(ctx.store, seenSpec, (seen) => markSeen(seen, ids, ctx.now()));
  ctx.io.out(`Marked ${String(ids.length)} session(s) as seen.`);
}

/** Local wall-clock time, HH:MM:SS. */
function clock(iso: string): string {
  return new Date(iso).toTimeString().slice(0, 8);
}

/** Who an alert is about: the ticket, else the project, else the session. */
function subject(row: SessionRow): string {
  const who = [row.instance?.ticket?.id ?? row.project?.key, row.facts.sessionId.slice(0, 8)];
  const title = row.facts.title ? ` ${truncate(row.facts.title, 60)}` : '';
  return `${who.filter((w) => w !== undefined).join(' ')}${title}`;
}

/** Prints a line each time a session needs the user or has an unread answer. */
export async function watchCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: { bell: { type: 'boolean', default: false } },
  });
  await ctx.hooks.cleanup();
  ctx.io.out(
    `Watching sessions. A line appears when one needs you or has an unread answer for ${String(ALERT_DELAY_MS / 1000)} s. Ctrl+C to stop.`,
  );
  let memory: AlertMemory | undefined;
  while (!ctx.stopRequested()) {
    const now = ctx.now();
    const rows = await rowsNow(ctx, false);
    const watched = rows.map((r) => ({
      key: r.instance?.id ?? r.facts.sessionId,
      status: r.status,
      item: r,
    }));
    const result = nextAlerts(memory, watched, now);
    memory = result.memory;
    for (const alert of result.alerts) {
      const line = `${clock(now)}  ${statusText(alert.status)}  ${subject(alert.item)}`;
      ctx.io.out(values.bell ? `${line}\x07` : line);
    }
    await ctx.sleep(1000);
  }
}
