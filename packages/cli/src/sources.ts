// The two ticket sources: Dranops' own store, and a project's GitHub issues
// through `gh`. Both only read what is stored, except `sync` and `setState` of
// GitHub, which the user asks for.

import {
  CLOSED_ISSUE_LIMIT,
  editTicket,
  fail,
  findTicket,
  GH_ISSUE_FIELDS,
  GH_PULL_FIELDS,
  mergePulls,
  mergeSynced,
  ok,
  OPEN_ISSUE_LIMIT,
  parseGhIssues,
  parseGhPulls,
  PULL_LIMIT,
  pullsSpec,
  replaceTicket,
  ticketsSpec,
  ticketSyncsSpec,
  type Project,
  type Result,
  type Ticket,
  type TicketSource,
  type TicketState,
  type TicketSync,
} from '@dranops/core';

import type { Context } from './context.js';

async function stored(ctx: Context): Promise<Result<Ticket[]>> {
  return ctx.store.load(ticketsSpec);
}

/** Tickets written in Dranops. */
export function localSource(ctx: Context): TicketSource {
  const mine = (t: Ticket) => t.ref.source === 'local';
  return {
    kind: 'local',
    async list() {
      const all = await stored(ctx);
      return all.ok ? ok(all.value.filter(mine)) : all;
    },
    async get(id) {
      const all = await stored(ctx);
      if (!all.ok) return all;
      const found = findTicket(all.value, id);
      return ok(found && mine(found) ? found : undefined);
    },
    async setState(id, state) {
      let changed: Ticket | undefined;
      let refusal: string | undefined;
      const result = await ctx.store.update(ticketsSpec, (fresh) => {
        const current = findTicket(fresh, id);
        if (!current || !mine(current)) {
          refusal = `No ticket "${id}".`;
          return fresh;
        }
        const edited = editTicket(current, [], { state }, ctx.now());
        if (!edited.ok) {
          refusal = edited.error;
          return fresh;
        }
        changed = edited.value;
        return replaceTicket(fresh, edited.value);
      });
      if (!result.ok) return result;
      if (refusal !== undefined) return fail(refusal);
      return changed ? ok(changed) : fail(`No ticket "${id}".`);
    },
  };
}

const issueArgs = (repo: string, state: 'open' | 'closed', limit: number): string[] => [
  'issue',
  'list',
  '--repo',
  repo,
  '--state',
  state,
  '--limit',
  String(limit),
  '--json',
  GH_ISSUE_FIELDS,
];

/** Records how a sync of the project went: when it worked, or why it did not. */
async function recordSync(
  ctx: Context,
  projectId: string,
  outcome: { readonly login?: string } | { readonly failure: string },
): Promise<void> {
  const now = ctx.now();
  await ctx.store.update(ticketSyncsSpec, (fresh) => {
    const old = fresh.find((s) => s.projectId === projectId);
    let next: TicketSync;
    if ('failure' in outcome) {
      next = { ...old, projectId, failure: { at: now, reason: outcome.failure } };
    } else {
      const login = outcome.login ?? old?.login;
      next = { projectId, syncedAt: now, ...(login !== undefined ? { login } : {}) };
    }
    return [...fresh.filter((s) => s.projectId !== projectId), next];
  });
}

/** A project's GitHub issues, as last synced; `sync` reads them again with `gh`. */
export function githubSource(ctx: Context, project: Project): TicketSource {
  const link = project.github;
  const prefix = link ? `${link.key}-` : undefined;
  const mine = (t: Ticket) =>
    t.ref.source === 'github' && prefix !== undefined && t.ref.id.startsWith(prefix);
  const gh = async (args: string[]): Promise<Result<string>> => {
    const result = await ctx.gh(project.environment, args);
    return result.ok ? ok(result.value.out) : result;
  };
  const number = (id: string) => id.slice(prefix?.length ?? 0);
  const get = async (id: string): Promise<Result<Ticket | undefined>> => {
    const all = await stored(ctx);
    if (!all.ok) return all;
    const found = findTicket(all.value, id);
    return ok(found && mine(found) ? found : undefined);
  };
  return {
    kind: 'github',
    async list() {
      const all = await stored(ctx);
      return all.ok ? ok(all.value.filter(mine)) : all;
    },
    get,
    async sync() {
      if (!link) return fail(`${project.key} is not linked to GitHub.`);
      const failed = async (reason: string) => {
        await recordSync(ctx, project.id, { failure: reason });
        return fail(reason);
      };
      const openOut = await gh(issueArgs(link.repo, 'open', OPEN_ISSUE_LIMIT));
      if (!openOut.ok) return failed(openOut.error);
      const closedOut = await gh(issueArgs(link.repo, 'closed', CLOSED_ISSUE_LIMIT));
      if (!closedOut.ok) return failed(closedOut.error);
      const pullsOut = await gh([
        'pr',
        'list',
        '--repo',
        link.repo,
        '--state',
        'all',
        '--limit',
        String(PULL_LIMIT),
        '--json',
        GH_PULL_FIELDS,
      ]);
      if (!pullsOut.ok) return failed(pullsOut.error);
      const open = parseGhIssues(openOut.value, link, project.id);
      if (!open.ok) return failed(open.error);
      const closed = parseGhIssues(closedOut.value, link, project.id);
      if (!closed.ok) return failed(closed.error);
      const pulls = parseGhPulls(pullsOut.value, project.id);
      if (!pulls.ok) return failed(pulls.error);
      // Only for `assignee:@me`: a failure here does not fail the sync.
      const user = await gh(['api', 'user', '--jq', '.login']);
      const login = user.ok ? user.value.trim() : undefined;

      const saved = await ctx.store.update(ticketsSpec, (fresh) =>
        mergeSynced(fresh, project, { open: open.value, closed: closed.value }, ctx.now()),
      );
      if (!saved.ok) return saved;
      const savedPulls = await ctx.store.update(pullsSpec, (fresh) =>
        mergePulls(fresh, project.id, pulls.value),
      );
      if (!savedPulls.ok) return savedPulls;
      await recordSync(ctx, project.id, login ? { login } : {});
      const warnings: string[] = [];
      if (open.value.length >= OPEN_ISSUE_LIMIT) {
        warnings.push(
          `Only the first ${String(OPEN_ISSUE_LIMIT)} open issues of ${link.repo} were read.`,
        );
      }
      if (pulls.value.length >= PULL_LIMIT) {
        warnings.push(
          `Only the last ${String(PULL_LIMIT)} pull requests of ${link.repo} were read.`,
        );
      }
      return ok({
        tickets: open.value.length + closed.value.length,
        pullRequests: pulls.value.length,
        warnings,
      });
    },
    async setState(id, state: TicketState) {
      if (!link) return fail(`${project.key} is not linked to GitHub.`);
      const current = await get(id);
      if (!current.ok) return current;
      const ticket = current.value;
      if (!ticket) return fail(`No ticket "${id}".`);
      if (ticket.state === state) return fail(`${ticket.ref.id} is already ${state}.`);
      const done = await gh([
        'issue',
        state === 'closed' ? 'close' : 'reopen',
        number(ticket.ref.id),
        '--repo',
        link.repo,
      ]);
      if (!done.ok) return done;
      const changed: Ticket = { ...ticket, state, updatedAt: ctx.now() };
      const saved = await ctx.store.update(ticketsSpec, (fresh) => replaceTicket(fresh, changed));
      return saved.ok ? ok(changed) : saved;
    },
  };
}

/** The source a ticket id belongs to: the GitHub link whose key it has, else Dranops. */
export function sourceOf(ctx: Context, projects: readonly Project[], id: string): TicketSource {
  const upper = id.toUpperCase();
  const linked = projects.find((p) => p.github && upper.startsWith(`${p.github.key}-`));
  return linked ? githubSource(ctx, linked) : localSource(ctx);
}
