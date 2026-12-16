// Linear and Asana, read by the agent CLI with its own connector: Dranops
// holds no token for them (docs/plan/v12.md, Revisions). Everything about the
// request and the reply is decided here and tested with fabricated text; the
// adapter that runs the agent CLI stays thin.

import {
  deriveProjectKey,
  PROJECT_KEY_PATTERN,
  uniqueProjectKey,
  type TrackerLink,
  type TrackerService,
} from '../domain/project.js';
import { TICKET_CODE_PATTERN, type Ticket } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';
import { mergeRead } from './github.js';

/** Tickets asked for in one read; a reply at the limit may be incomplete, and says so. */
export const TRACKER_ISSUE_LIMIT = 250;
/** Closed tickets are read for that many days back, to show what was just done. */
export const TRACKER_CLOSED_DAYS = 14;

export const TRACKER_NAMES: Readonly<Record<TrackerService, string>> = {
  linear: 'Linear',
  asana: 'Asana',
};

/**
 * The link of a project to a Linear team or an Asana project. A Linear team's
 * issues already carry its key, so that key is the link's; an Asana project
 * gets the user's key, or one derived from its name. Never a key in use.
 */
export function trackerLink(
  service: TrackerService,
  scope: string,
  taken: ReadonlySet<string>,
  wantedKey?: string,
): Result<TrackerLink> {
  const trimmed = scope.trim();
  if (service === 'linear') {
    const key = trimmed.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) {
      return fail(`"${trimmed}" is not a Linear team key (2 to 10 letters, e.g. ENG).`);
    }
    if (wantedKey !== undefined && wantedKey.toUpperCase() !== key) {
      return fail(`The issues of the Linear team ${key} keep its key: ${key}-<n>.`);
    }
    if (taken.has(key)) return fail(`The key ${key} is already used.`);
    return ok({ service, scope: key, key });
  }
  if (trimmed === '') return fail('Give the name or the id of the Asana project.');
  if (wantedKey !== undefined) {
    const key = wantedKey.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) return fail('A key is 2 to 10 letters, e.g. WEB.');
    if (taken.has(key)) return fail(`The key ${key} is already used.`);
    return ok({ service, scope: trimmed, key });
  }
  const derived = deriveProjectKey(trimmed);
  if (derived === undefined) {
    return fail(`Cannot derive a key from "${trimmed}"; give one with --ticket-key.`);
  }
  return ok({ service, scope: trimmed, key: uniqueProjectKey(derived, taken) });
}

/**
 * The tools the read may use. Linear's listing tool only. Asana's server names
 * its tools in its own way: the whole server is allowed, and the request says
 * to read only (docs/validation/v12.md).
 */
export function trackerTools(service: TrackerService): readonly string[] {
  return service === 'linear' ? ['mcp__linear__list_issues'] : ['mcp__asana'];
}

const FIELDS =
  '"id", "title", "description", "done" (true when completed or canceled), ' +
  '"labels" (names), "assignees" (names), "url", "createdAt", "updatedAt"';

/** What the agent CLI is asked, in English: a machine request, not a user-facing text. */
export function trackerPrompt(link: TrackerLink, now: string): string {
  const since = new Date(Date.parse(now) - TRACKER_CLOSED_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const scope = JSON.stringify(link.scope);
  const what =
    link.service === 'linear'
      ? `the issues of the Linear team whose key is ${scope}`
      : `the tasks of the Asana project whose name or id is ${scope}`;
  const id =
    link.service === 'linear'
      ? `"id" is the issue's identifier, such as ${link.key}-12`
      : `"id" is the task's gid`;
  return [
    `Using the ${link.service} tools only, and only to read (change nothing), list ${what}:`,
    `every one not completed or canceled, and those completed or canceled since ${since};`,
    `at most ${String(TRACKER_ISSUE_LIMIT)}.`,
    `Reply with only a JSON array, no prose and no code fence: one object per item with ${FIELDS}; ${id}.`,
    'If the tools are missing or fail, reply with only {"error": "<why>"}.',
  ].join(' ');
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const FENCE = /```(?:json)?\s*([\s\S]*?)```/;

/**
 * The items out of what the agent CLI printed with `--output-format json`.
 * The reply may come in a code fence even when told not to.
 */
export function parseTrackerReply(output: string): Result<unknown[]> {
  let envelope: unknown;
  try {
    envelope = JSON.parse(output);
  } catch {
    return fail('The agent CLI printed something that is not its JSON result.');
  }
  if (!isObject(envelope)) return fail('The agent CLI printed something that is not its result.');
  const reply = (text(envelope.result) ?? '').trim();
  if (envelope.is_error === true || envelope.subtype !== 'success') {
    const why = reply !== '' ? reply : (text(envelope.subtype) ?? 'unknown error');
    return fail(`The agent CLI could not finish the read: ${why}`);
  }
  const body = (FENCE.exec(reply)?.[1] ?? reply).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return fail(`The agent replied with something that is not JSON: ${reply.slice(0, 200)}`);
  }
  if (isObject(parsed) && typeof parsed.error === 'string') {
    return fail(`The agent could not read the tickets: ${parsed.error}`);
  }
  return Array.isArray(parsed) ? ok(parsed) : fail('The agent did not reply with a list.');
}

const names = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim())
    : [];

interface Item {
  readonly externalId: string;
  readonly ticket: Omit<Ticket, 'ref'>;
}

function readItem(item: unknown, projectId: string): Result<Item> {
  if (!isObject(item)) return fail('an item is not an object');
  const id = text(item.id)?.trim() ?? (typeof item.id === 'number' ? String(item.id) : '');
  if (id === '') return fail('an item has no id');
  const title = text(item.title)?.trim() ?? '';
  if (title === '') return fail(`${id} has no title`);
  const updatedAt = text(item.updatedAt);
  if (updatedAt === undefined || Number.isNaN(Date.parse(updatedAt))) {
    return fail(`${id} has no update date`);
  }
  const createdAt = text(item.createdAt) ?? updatedAt;
  const url = text(item.url);
  return ok({
    externalId: id,
    ticket: {
      title,
      body: text(item.description) ?? '',
      state: item.done === true ? 'closed' : 'open',
      projectIds: [projectId],
      createdAt,
      updatedAt,
      labels: names(item.labels),
      assignees: names(item.assignees),
      ...(url !== undefined && url !== '' ? { url } : {}),
      externalId: id,
    },
  });
}

/**
 * The read items as tickets of the project. A Linear issue keeps its id; an
 * Asana task keeps the number it was given, and a new one gets the next free
 * number, in order of creation. One malformed item fails the whole read.
 */
export function trackerTickets(
  items: readonly unknown[],
  link: TrackerLink,
  projectId: string,
  stored: readonly Ticket[],
): Result<Ticket[]> {
  const read: Item[] = [];
  for (const raw of items) {
    const item = readItem(raw, projectId);
    if (!item.ok) return fail(`The agent replied with an unexpected item: ${item.error}.`);
    read.push(item.value);
  }
  if (link.service === 'linear') {
    const tickets: Ticket[] = [];
    for (const { externalId, ticket } of read) {
      const id = externalId.toUpperCase();
      const match = TICKET_CODE_PATTERN.exec(id);
      if (match?.[1] !== link.key) {
        return fail(`The agent replied with ${externalId}, not an issue of the team ${link.key}.`);
      }
      tickets.push({ ...ticket, ref: { source: 'linear', id } });
    }
    return ok(tickets);
  }
  const mine = stored.filter(
    (t) => t.ref.source === 'asana' && t.ref.id.startsWith(`${link.key}-`),
  );
  const known = new Map<string, string>();
  let highest = 0;
  for (const t of mine) {
    if (t.externalId !== undefined) known.set(t.externalId, t.ref.id);
    const n = Number(TICKET_CODE_PATTERN.exec(t.ref.id)?.[2] ?? 0);
    highest = Math.max(highest, n);
  }
  const fresh = read
    .filter((i) => !known.has(i.externalId))
    .sort((a, b) => Date.parse(a.ticket.createdAt) - Date.parse(b.ticket.createdAt));
  for (const item of fresh) {
    highest += 1;
    known.set(item.externalId, `${link.key}-${String(highest)}`);
  }
  return ok(
    read.map(({ externalId, ticket }) => ({
      ...ticket,
      ref: { source: 'asana' as const, id: known.get(externalId) ?? '' },
    })),
  );
}

/** The project's Linear or Asana tickets after a read (see `mergeRead`). */
export function mergeTracker(
  stored: readonly Ticket[],
  link: TrackerLink,
  read: readonly Ticket[],
  now: string,
): Ticket[] {
  const ours = (t: Ticket) => t.ref.source === link.service && t.ref.id.startsWith(`${link.key}-`);
  return mergeRead(stored, ours, read, now);
}

/** Whether the server of a service connects, as `claude mcp list` prints it in the reads' folder. */
export type TrackerServerState = 'connected' | 'signed-out' | 'failed' | 'missing';

/** The state of the server named after the service in `claude mcp list` output. */
export function trackerServerState(output: string, service: TrackerService): TrackerServerState {
  const line = output.split(/\r?\n/).find((l) => l.startsWith(`${service}: `));
  if (line === undefined) return 'missing';
  if (/✔|connected$/i.test(line) && !/failed/i.test(line)) return 'connected';
  if (/needs authentication/i.test(line)) return 'signed-out';
  return 'failed';
}

const SERVER_URLS: Readonly<Record<TrackerService, string>> = {
  linear: 'https://mcp.linear.app/mcp',
  asana: 'https://mcp.asana.com/v2/mcp',
};

/**
 * The command that registers the service's server in the reads' folder.
 * Asana's needs an app of the user's in its developer console, whose
 * callback is http://localhost:8080/callback; the secret is asked for.
 */
export function trackerSetupCommand(service: TrackerService): string {
  const options =
    service === 'asana' ? '--client-id <app client id> --client-secret --callback-port 8080 ' : '';
  return `claude mcp add --scope local --transport http ${options}${service} ${SERVER_URLS[service]}`;
}
