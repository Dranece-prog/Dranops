// What `gh` prints, read into tickets and pull requests. The adapter that runs
// `gh` stays thin: every decision about its output is made here, and tested
// with fabricated JSON.

import {
  deriveProjectKey,
  PROJECT_KEY_PATTERN,
  uniqueProjectKey,
  type GithubLink,
  type Project,
} from '../domain/project.js';
import type { PullRequest, PullRequestState } from '../domain/pull-request.js';
import type { Ticket } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';

/** The fields asked of `gh issue list --json`. */
export const GH_ISSUE_FIELDS =
  'number,title,body,state,labels,assignees,milestone,url,createdAt,updatedAt';

/** The fields asked of `gh pr list --json`. */
export const GH_PULL_FIELDS =
  'number,title,state,headRefName,isDraft,url,updatedAt,closingIssuesReferences';

/** Open issues read in one sync; beyond it the list is incomplete, and says so. */
export const OPEN_ISSUE_LIMIT = 1000;
/** Recently closed issues read in one sync, to show what was just done. */
export const CLOSED_ISSUE_LIMIT = 100;
export const PULL_LIMIT = 300;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isGithubRepo(text: string): boolean {
  return REPO_PATTERN.test(text) && !text.split('/').some((part) => part === '.' || part === '..');
}

/**
 * `<owner>/<name>` of a GitHub remote URL (https, ssh or scp-like), or
 * undefined when the remote is not on github.com.
 */
export function parseGithubRemote(url: string): string | undefined {
  const trimmed = url.trim();
  const match =
    /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(
      trimmed,
    );
  const repo = match?.[1];
  return repo !== undefined && isGithubRepo(repo) ? repo : undefined;
}

/**
 * The link of a project to its repository. The key is the user's, or derived
 * from the repository's name; it never takes a key already in use.
 */
export function githubLink(
  repo: string,
  taken: ReadonlySet<string>,
  wantedKey?: string,
): Result<GithubLink> {
  if (!isGithubRepo(repo)) return fail(`"${repo}" is not a GitHub repository (<owner>/<name>).`);
  if (wantedKey !== undefined) {
    const key = wantedKey.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) return fail('A key is 2 to 10 letters, e.g. WEB.');
    if (taken.has(key)) return fail(`The key ${key} is already used.`);
    return ok({ repo, key });
  }
  const name = repo.split('/')[1] ?? '';
  const derived = deriveProjectKey(name);
  if (derived === undefined) {
    return fail(`Cannot derive a key from "${name}"; give one with --ticket-key.`);
  }
  return ok({ repo, key: uniqueProjectKey(derived, taken) });
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function parseArray(text: string, what: string): Result<unknown[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(`gh printed something that is not JSON for the ${what}.`);
  }
  return Array.isArray(parsed) ? ok(parsed) : fail(`gh did not print a list of ${what}.`);
}

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Names out of a list of objects (`labels[].name`, `assignees[].login`). */
function names(v: unknown, field: string): string[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((item) => {
    const name = isObject(item) ? text(item[field]) : undefined;
    return name !== undefined && name !== '' ? [name] : [];
  });
}

/** One issue of `gh issue list --json <GH_ISSUE_FIELDS>`, as a ticket of the project. */
function issueTicket(item: unknown, link: GithubLink, projectId: string): Result<Ticket> {
  if (!isObject(item)) return fail('an issue is not an object');
  const { number, title, state } = item;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) {
    return fail('an issue has no number');
  }
  const where = `issue ${String(number)}`;
  if (typeof title !== 'string' || title.trim() === '') return fail(`${where} has no title`);
  if (state !== 'OPEN' && state !== 'CLOSED') return fail(`${where} has an unknown state`);
  const createdAt = text(item.createdAt);
  const updatedAt = text(item.updatedAt);
  if (createdAt === undefined || updatedAt === undefined) return fail(`${where} has no dates`);
  const milestone = isObject(item.milestone) ? text(item.milestone.title) : undefined;
  const url = text(item.url);
  return ok({
    ref: { source: 'github', id: `${link.key}-${String(number)}` },
    title: title.trim(),
    body: text(item.body) ?? '',
    state: state === 'OPEN' ? 'open' : 'closed',
    projectIds: [projectId],
    createdAt,
    updatedAt,
    labels: names(item.labels, 'name'),
    assignees: names(item.assignees, 'login'),
    ...(milestone !== undefined && milestone !== '' ? { milestone } : {}),
    ...(url !== undefined ? { url } : {}),
  });
}

/** `gh issue list --json` output → tickets; one malformed issue fails the whole read. */
export function parseGhIssues(json: string, link: GithubLink, projectId: string): Result<Ticket[]> {
  const list = parseArray(json, 'issues');
  if (!list.ok) return list;
  const tickets: Ticket[] = [];
  for (const item of list.value) {
    const ticket = issueTicket(item, link, projectId);
    if (!ticket.ok) return fail(`gh printed an unexpected issue: ${ticket.error}.`);
    tickets.push(ticket.value);
  }
  return ok(tickets);
}

const PULL_STATES: Readonly<Record<string, PullRequestState>> = {
  OPEN: 'open',
  CLOSED: 'closed',
  MERGED: 'merged',
};

/** `gh pr list --json <GH_PULL_FIELDS>` output → pull requests of the project. */
export function parseGhPulls(json: string, projectId: string): Result<PullRequest[]> {
  const list = parseArray(json, 'pull requests');
  if (!list.ok) return list;
  const pulls: PullRequest[] = [];
  for (const item of list.value) {
    const number = isObject(item) ? item.number : undefined;
    if (!isObject(item) || typeof number !== 'number' || !Number.isInteger(number)) {
      return fail('gh printed an unexpected pull request: it has no number.');
    }
    const state = PULL_STATES[text(item.state) ?? ''];
    const title = text(item.title);
    const branch = text(item.headRefName);
    if (state === undefined || title === undefined || branch === undefined) {
      return fail(`gh printed an unexpected pull request: ${String(number)} lacks a field.`);
    }
    const refs = Array.isArray(item.closingIssuesReferences) ? item.closingIssuesReferences : [];
    const closes = refs
      .map((r: unknown) => (isObject(r) ? text(r.url) : undefined))
      .filter((u): u is string => u !== undefined);
    pulls.push({
      projectId,
      number,
      title,
      state,
      branch,
      draft: item.isDraft === true,
      url: text(item.url) ?? '',
      updatedAt: text(item.updatedAt) ?? '',
      ...(closes.length > 0 ? { closes } : {}),
    });
  }
  return ok(pulls);
}

/** What a sync read for one project. */
export interface SyncedIssues {
  readonly open: readonly Ticket[];
  readonly closed: readonly Ticket[];
}

/**
 * The tickets after one source was read again. What the source says wins,
 * except the other projects the user added to a ticket, which only Dranops
 * knows. An open ticket of the source missing from what was read was closed
 * (or moved) since: it is kept, closed, so its instances keep their ticket.
 * Tickets the source does not own stay as they are.
 */
export function mergeRead(
  stored: readonly Ticket[],
  owns: (ticket: Ticket) => boolean,
  read: readonly Ticket[],
  now: string,
): Ticket[] {
  const fresh = new Map<string, Ticket>();
  for (const t of read) fresh.set(t.ref.id, t);
  const result: Ticket[] = [];
  const kept = new Set<string>();
  for (const old of stored) {
    if (!owns(old)) {
      result.push(old);
      continue;
    }
    kept.add(old.ref.id);
    const update = fresh.get(old.ref.id);
    if (update) {
      const extra = old.projectIds.filter((id) => !update.projectIds.includes(id));
      result.push({ ...update, projectIds: [...update.projectIds, ...extra] });
    } else if (old.state === 'open') {
      result.push({ ...old, state: 'closed', updatedAt: now });
    } else {
      result.push(old);
    }
  }
  for (const [id, t] of fresh) if (!kept.has(id)) result.push(t);
  return result;
}

/** The project's GitHub tickets after a sync (see `mergeRead`). */
export function mergeSynced(
  stored: readonly Ticket[],
  project: Pick<Project, 'id' | 'github'>,
  read: SyncedIssues,
  now: string,
): Ticket[] {
  const key = project.github?.key;
  const ours = (t: Ticket) =>
    t.ref.source === 'github' && key !== undefined && t.ref.id.startsWith(`${key}-`);
  return mergeRead(stored, ours, [...read.closed, ...read.open], now);
}

/** A project's pull requests replaced by those just read; other projects' stay. */
export function mergePulls(
  stored: readonly PullRequest[],
  projectId: string,
  read: readonly PullRequest[],
): PullRequest[] {
  return [...stored.filter((p) => p.projectId !== projectId), ...read];
}
