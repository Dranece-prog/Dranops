import { parseArgs } from 'node:util';

import {
  adoptSession,
  findInstance,
  focusTarget,
  instancesSpec,
  matchSessions,
  projectsSpec,
  ticketsSpec,
  type FocusOutcome,
  type SessionFacts,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, UsageError, type Context } from '../context.js';

export const ADOPT_USAGE = [
  'dranops adopt <session-id-prefix> [--ticket <id>]',
  'dranops focus <instance|ticket|session-id-prefix>',
];

const WEEK_MS = 7 * 24 * 3600 * 1000;

const short = (id: string): string => id.slice(0, 8);

/** Said of an adopted session still running in the terminal it was started in. */
export function runsElsewhere(instanceRef: string): string {
  return `dranops focus ${instanceRef} brings that window to the front.`;
}

/** The one session a prefix names, among those running or ended this week. */
async function sessionByPrefix(ctx: Context, prefix: string): Promise<SessionFacts> {
  const since = new Date(Date.parse(ctx.now()) - WEEK_MS).toISOString();
  const matches = matchSessions(await ctx.agent.snapshot({ endedSince: since }), prefix);
  const [only] = matches;
  if (!only) throw new CommandError(`No session starts with "${prefix}".`);
  if (matches.length > 1) {
    throw new CommandError(
      `"${prefix}" matches ${String(matches.length)} sessions; give more characters.`,
    );
  }
  return only;
}

export async function adoptCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { ticket: { type: 'string' } },
  });
  const [prefix] = positionals;
  if (prefix === undefined) throw new UsageError('adopt needs a session id prefix');
  const session = await sessionByPrefix(ctx, prefix);
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const tickets = await loadOrFail(ctx.store, ticketsSpec);
  const id = ctx.newId();
  const now = ctx.now();
  let adopted: ReturnType<typeof adoptSession> | undefined;
  // Checked again where it is saved: another adoption may have taken the session.
  await updateOrFail(ctx.store, instancesSpec, (instances) => {
    adopted = adoptSession({
      session,
      projects,
      tickets,
      instances,
      ...(values.ticket !== undefined ? { ticket: values.ticket } : {}),
      id,
      now,
      rules: ctx.rules,
    });
    if (!adopted.ok) throw new CommandError(adopted.error);
    return [...instances, adopted.value];
  });
  if (!adopted?.ok) return;
  const instance = adopted.value;
  const project = projects.find((p) => p.id === instance.projectIds[0]);
  const parts = [
    `session ${short(session.sessionId)}`,
    ...(project ? [`project ${project.key}`] : []),
    ...(instance.ticket ? [`ticket ${instance.ticket.id}`] : []),
  ];
  const ref = short(instance.id);
  ctx.io.out(`Instance ${ref} adopted: ${parts.join(', ')}.`);
  ctx.io.out(
    session.alive === false
      ? `Continue it here with: dranops resume ${ref}`
      : `It runs in another terminal: ${runsElsewhere(ref)} Once it is closed there, dranops resume ${ref} continues it here.`,
  );
}

const FOCUS_FAILURES: Record<Exclude<FocusOutcome, 'front'>, (session: string) => string> = {
  'no-window': (s) => `No window was found for session ${s}.`,
  refused: (s) => `The system did not let the window of session ${s} come to the front.`,
  failed: (s) => `The window of session ${s} could not be looked for.`,
  'no-tool': () => 'Bringing a window to the front on Linux needs wmctrl, in an X11 session.',
};

export async function focusCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [ref] = positionals;
  if (ref === undefined) throw new UsageError('focus needs an instance, a ticket or a session');
  const found = findInstance(await loadOrFail(ctx.store, instancesSpec), ref);
  let session: SessionFacts;
  if (found.ok) {
    const id = found.value.sessionIds.at(-1) ?? '';
    const facts = await ctx.agent.snapshot({ include: [id] });
    const current = facts.find((f) => f.sessionId === id);
    if (!current) throw new CommandError(`Session ${id} is not running.`);
    session = current;
  } else {
    session = await sessionByPrefix(ctx, ref);
  }
  const target = focusTarget(session);
  if (!target.ok) throw new CommandError(target.error);
  if (!ctx.focusWindow) {
    throw new CommandError(
      'Bringing a window to the front works on Windows, macOS and Linux only.',
    );
  }
  const outcome = await ctx.focusWindow(target.value);
  if (outcome !== 'front')
    throw new CommandError(FOCUS_FAILURES[outcome](short(session.sessionId)));
  ctx.io.out(`The window of session ${short(session.sessionId)} is in front.`);
}
