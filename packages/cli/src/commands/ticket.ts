import { parseArgs } from 'node:util';

import {
  addTicket,
  detachedTickets,
  isDetachedTicket,
  ALL_PROJECTS_SCOPE,
  editTicket,
  filterTickets,
  findProject,
  findTicket,
  isStaleList,
  parseTicketFilter,
  projectsSpec,
  rememberedFilter,
  rememberFilter,
  replaceTicket,
  ticketFiltersSpec,
  ticketsSpec,
  ticketSyncsSpec,
  instancesSpec,
  pullsSpec,
  notesFor,
  notesSpec,
  ticketLinks,
  type ProjectBranches,
  type Project,
  type Ticket,
  type TicketChanges,
  type TicketState,
  type TicketSync,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  unwrap,
  updateOrFail,
  UsageError,
  type Context,
} from '../context.js';
import { json, table } from '../format.js';
import { githubSource, sourceOf, trackerName, trackerSource } from '../sources.js';
import { formatAge } from './sessions.js';

export const TICKET_USAGE = [
  'dranops ticket add --project <p> [--project <p2>] --title <title> [--body <text>]',
  'dranops ticket list [--project <p>] [--filter <rules>] [--state open|closed|all] [--all] [--json]',
  'dranops ticket sync [<project>...]',
  'dranops ticket show <ID> [--json]',
  'dranops ticket edit <ID> [--title <t>] [--body <b>] [--add-project <p>] [--remove-project <p>]',
  'dranops ticket close <ID>',
  'dranops ticket reopen <ID>',
];

function projectKeys(ticket: Ticket, projects: readonly Project[]): string {
  return ticket.projectIds
    .map((id) => projects.find((p) => p.id === id)?.key ?? '(removed)')
    .join(',');
}

/** The filter text a list uses: the one given, else the remembered one; `--state` replaces its state rules. */
function listFilter(given: string | undefined, remembered: string, state: string | undefined) {
  const text = given ?? remembered;
  if (state === undefined) return text;
  const others = unwrap(parseTicketFilter(text)).filter((r) => r.key !== 'state');
  const rest = others.map((r) => {
    const value = /\s/.test(r.value) ? `"${r.value}"` : r.value;
    return `${r.negated ? '-' : ''}${r.key === 'text' ? '' : `${r.key}:`}${value}`;
  });
  return [`state:${state}`, ...rest].join(' ');
}

/** One link's "synced 3h ago", and why the last attempt failed when it did. */
function syncLine(
  name: string,
  what: string,
  project: Project,
  sync: TicketSync | undefined,
  now: string,
): string[] {
  const lines = [
    sync?.syncedAt === undefined
      ? `${name}: never synced. Read its ${what} with: dranops ticket sync ${project.key}`
      : `${name}: synced ${formatAge(sync.syncedAt, now)} ago${isStaleList(sync.syncedAt, now) ? ', may be out of date' : ''}.`,
  ];
  if (sync?.failure) {
    lines.push(
      `  The last sync failed ${formatAge(sync.failure.at, now)} ago: ${sync.failure.reason}`,
    );
  }
  return lines;
}

/** How each link of the project was last read: GitHub, then Linear or Asana. */
function syncLines(project: Project, syncs: readonly TicketSync[], now: string): string[] {
  const of = (source: TicketSync['source']) =>
    syncs.find((s) => s.projectId === project.id && s.source === source);
  const lines: string[] = [];
  if (project.github) {
    const name = `${project.key} (GitHub ${project.github.repo})`;
    lines.push(...syncLine(name, 'issues', project, of(undefined), now));
  }
  if (project.tracker) {
    const name = `${project.key} (${trackerName(project.tracker).replace(/^the /, '')})`;
    lines.push(...syncLine(name, 'tickets', project, of(project.tracker.service), now));
  }
  return lines;
}

/** "GitHub", "Linear" or "Asana": where a ticket can be opened or closed. */
const SOURCE_NAMES: Readonly<Record<string, string>> = {
  github: 'GitHub',
  linear: 'Linear',
  asana: 'Asana',
};

/** What a ticket is tied to: its branches, pull requests and instances. */
export interface TicketLinksView {
  readonly branches: readonly {
    readonly project: string;
    readonly name: string;
    readonly local: boolean;
    readonly remote: boolean;
  }[];
  readonly pullRequests: readonly {
    readonly project: string;
    readonly number: number;
    readonly title: string;
    readonly state: string;
    readonly draft: boolean;
    readonly branch: string;
    readonly branchKnown: boolean;
    readonly url: string;
  }[];
  readonly instances: readonly {
    readonly id: string;
    readonly state: string;
    readonly folders: readonly {
      readonly project: string;
      readonly path: string;
      readonly worktree: boolean;
      readonly branch?: string;
    }[];
  }[];
  /** Projects of the ticket whose repository git could not read. */
  readonly unreadable: readonly string[];
  /** Projects in a WSL distribution that is stopped: not read, so as not to start it. */
  readonly stopped: readonly { readonly project: string; readonly distro: string }[];
}

/**
 * Reads, without the network, the branches of the ticket's projects (as last
 * fetched), the pull requests as last synced, and the instances on the ticket.
 */
async function linksOf(
  ctx: Context,
  ticket: Ticket,
  projects: readonly Project[],
): Promise<TicketLinksView> {
  const keyOf = (id: string) => projects.find((p) => p.id === id)?.key ?? '(removed)';
  const repos: ProjectBranches[] = [];
  const unreadable: string[] = [];
  const stopped: { project: string; distro: string }[] = [];
  const running = await ctx.runningDistros();
  for (const id of ticket.projectIds) {
    const project = projects.find((p) => p.id === id);
    if (!project) continue;
    const { environment } = project;
    if (environment.kind === 'wsl' && !running.includes(environment.distro)) {
      stopped.push({ project: project.key, distro: environment.distro });
      continue;
    }
    const state = await ctx.git(project.environment).state(project.path);
    if (state === undefined) {
      unreadable.push(project.key);
      continue;
    }
    repos.push({
      projectId: project.id,
      branches: state.branches,
      ...(state.baseBranch !== undefined ? { baseBranch: state.baseBranch } : {}),
      ...(project.github ? { github: project.github.repo } : {}),
    });
  }
  const pulls = await loadOrFail(ctx.store, pullsSpec);
  const links = ticketLinks(ticket, repos, pulls);
  const instances = (await loadOrFail(ctx.store, instancesSpec)).filter(
    (i) => i.ticket?.id === ticket.ref.id,
  );
  return {
    branches: links.branches.map((b) => ({
      project: keyOf(b.projectId),
      name: b.name,
      local: b.local,
      remote: b.remote,
    })),
    pullRequests: links.pulls.map((p) => ({
      project: keyOf(p.projectId),
      number: p.number,
      title: p.title,
      state: p.state,
      draft: p.draft,
      branch: p.branch,
      branchKnown: p.branchKnown,
      url: p.url,
    })),
    instances: instances.map((i) => ({
      id: i.id,
      state: i.state,
      folders: (i.folders ?? []).map((f) => ({
        project: keyOf(f.projectId),
        path: f.path,
        worktree: f.worktree,
        ...(f.branch !== undefined ? { branch: f.branch } : {}),
      })),
    })),
    unreadable,
    stopped,
  };
}

function describeLinks(links: TicketLinksView): string[] {
  const lines: string[] = [];
  const where = (b: { local: boolean; remote: boolean }) =>
    b.local && b.remote ? 'local and origin' : b.local ? 'local only' : 'origin only';
  links.branches.forEach((b, i) => {
    lines.push(`  ${i === 0 ? 'branches' : '        '}  ${b.project} ${b.name} (${where(b)})`);
  });
  links.pullRequests.forEach((p, i) => {
    const state = `${p.state}${p.draft ? ', draft' : ''}${p.branchKnown ? '' : ', branch not here'}`;
    lines.push(
      `  ${i === 0 ? 'pulls   ' : '        '}  ${p.project} #${String(p.number)} (${state}) ${p.title}`,
    );
  });
  links.instances.forEach((inst, i) => {
    const folder = inst.folders[0];
    const place = folder
      ? ` ${folder.worktree ? 'worktree ' : ''}${folder.path}${folder.branch !== undefined ? ` on ${folder.branch}` : ''}`
      : '';
    lines.push(
      `  ${i === 0 ? 'instances' : '         '} ${inst.id.slice(0, 8)} ${inst.state}${place}`,
    );
  });
  for (const key of links.unreadable) lines.push(`  git could not read the repository of ${key}.`);
  for (const { project, distro } of links.stopped) {
    lines.push(
      `  ${distro} is stopped: the branches of ${project} are not read, so as not to start it.`,
    );
  }
  return lines;
}

export async function ticketCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      project: { type: 'string', multiple: true },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string' },
      filter: { type: 'string' },
      all: { type: 'boolean', default: false },
      'add-project': { type: 'string', multiple: true },
      'remove-project': { type: 'string', multiple: true },
      json: { type: 'boolean', default: false },
    },
  });
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const tickets = await loadOrFail(ctx.store, ticketsSpec);

  const target = (): Ticket => {
    const [id] = positionals;
    if (id === undefined) throw new UsageError(`ticket ${sub ?? ''} needs a ticket id`);
    const ticket = findTicket(tickets, id);
    if (!ticket) throw new CommandError(`No ticket "${id}".`);
    return ticket;
  };
  const save = async (changes: TicketChanges, message: (t: Ticket) => string): Promise<void> => {
    const { ref } = target();
    let updated: Ticket | undefined;
    await updateOrFail(ctx.store, ticketsSpec, (fresh) => {
      const current = fresh.find((t) => t.ref.id === ref.id);
      if (!current) throw new CommandError(`No ticket "${ref.id}".`);
      updated = unwrap(editTicket(current, projects, changes, ctx.now()));
      return replaceTicket(fresh, updated);
    });
    if (updated) ctx.io.out(message(updated));
  };
  const setState = async (state: TicketState, done: string): Promise<void> => {
    const ticket = target();
    const source = sourceOf(ctx, projects, ticket.ref.id);
    if (isDetachedTicket(ticket, projects)) {
      const name = SOURCE_NAMES[ticket.ref.source] ?? ticket.ref.source;
      let changed: Ticket | undefined;
      await updateOrFail(ctx.store, ticketsSpec, (fresh) => {
        const current = findTicket(fresh, ticket.ref.id);
        if (!current) throw new CommandError(`No ticket "${ticket.ref.id}".`);
        changed = unwrap(editTicket(current, [], { state }, ctx.now()));
        return replaceTicket(fresh, changed);
      });
      ctx.io.out(
        `${done} ${changed?.ref.id ?? ticket.ref.id} in Dranops; ${name} no longer feeds it.`,
      );
      return;
    }
    if (ticket.ref.source === 'linear' || ticket.ref.source === 'asana') {
      const name = SOURCE_NAMES[ticket.ref.source] ?? ticket.ref.source;
      throw new CommandError(`${ticket.ref.id} is a ${name} ticket: change it in ${name}.`);
    }
    if (!source.setState) throw new CommandError(`${ticket.ref.id} cannot be changed here.`);
    const changed = unwrap(await source.setState(ticket.ref.id, state));
    const where = changed.ref.source === 'github' ? ' on GitHub' : '';
    ctx.io.out(`${done} ${changed.ref.id}${where}.`);
  };

  switch (sub) {
    case 'add': {
      if (values.title === undefined) throw new UsageError('ticket add needs --title');
      const { title, body } = values;
      let ticket: Ticket | undefined;
      // The number is chosen under the lock: two additions never get the same one.
      await updateOrFail(ctx.store, ticketsSpec, (fresh) => {
        ticket = unwrap(
          addTicket(
            fresh,
            projects,
            {
              projectRefs: values.project ?? [],
              title,
              ...(body !== undefined ? { body } : {}),
            },
            ctx.now(),
          ),
        );
        return [...fresh, ticket];
      });
      if (ticket) ctx.io.out(`Created ${ticket.ref.id}: ${ticket.title}`);
      return;
    }
    case 'list': {
      const state = values.state;
      if (state !== undefined && state !== 'open' && state !== 'closed' && state !== 'all') {
        throw new UsageError('--state is open, closed or all');
      }
      const inScope: Project[] = [];
      for (const ref of values.project ?? []) {
        const project = findProject(projects, ref);
        if (!project) throw new CommandError(`No project "${ref}".`);
        inScope.push(project);
      }
      const [only] = inScope;
      const scope = inScope.length === 1 && only ? only.id : ALL_PROJECTS_SCOPE;
      const settings = await loadOrFail(ctx.store, ticketFiltersSpec);
      const text = listFilter(values.filter, rememberedFilter(settings, scope), state);
      const rules = unwrap(parseTicketFilter(text));
      // A filter typed is the list's filter from now on, as in the desktop app.
      if (values.filter !== undefined) {
        await updateOrFail(ctx.store, ticketFiltersSpec, (fresh) =>
          rememberFilter(fresh, scope, values.filter ?? ''),
        );
      }
      const scoped = tickets.filter(
        (t) => inScope.length === 0 || inScope.every((p) => t.projectIds.includes(p.id)),
      );
      const syncs = await loadOrFail(ctx.store, ticketSyncsSpec);
      const shownProjects = inScope.length > 0 ? inScope : projects;
      const login = shownProjects
        .map((p) => syncs.find((s) => s.projectId === p.id && s.source === undefined)?.login)
        .find((l) => l !== undefined);
      const { shown, hidden } = values.all
        ? { shown: scoped, hidden: 0 }
        : filterTickets(scoped, rules, login);
      if (values.json) {
        ctx.io.out(json(shown));
        return;
      }
      if (shown.length === 0) {
        ctx.io.out('No tickets.');
      } else {
        const rows = shown.map((t) => [
          t.ref.id,
          isDetachedTicket(t, projects) ? `${t.state}, detached` : t.state,
          projectKeys(t, projects),
          t.title,
        ]);
        for (const line of table(['ID', 'STATE', 'PROJECTS', 'TITLE'], rows)) ctx.io.out(line);
      }
      const detached = detachedTickets(scoped, projects).length;
      if (detached > 0) {
        ctx.io.out(
          `${String(detached)} open ticket(s) come from a source no project reads any more: close them with dranops ticket close <ID>.`,
        );
      }
      if (hidden > 0) {
        ctx.io.out(`${String(hidden)} hidden by "${text}" (--all shows them).`);
      }
      const now = ctx.now();
      for (const p of shownProjects) {
        for (const line of syncLines(p, syncs, now)) {
          ctx.io.out(line);
        }
      }
      return;
    }
    case 'sync': {
      const chosen: Project[] = [];
      for (const ref of positionals) {
        const project = findProject(projects, ref);
        if (!project) throw new CommandError(`No project "${ref}".`);
        if (!project.github && !project.tracker) {
          throw new CommandError(
            `${project.key} is not linked to GitHub, Linear or Asana: dranops project set ${project.key} --github origin`,
          );
        }
        chosen.push(project);
      }
      const linked =
        positionals.length > 0 ? chosen : projects.filter((p) => p.github ?? p.tracker);
      if (linked.length === 0) {
        ctx.io.out(
          'No project is linked to GitHub, Linear or Asana. Link one with: dranops project set <project> --github origin (or --linear <team key>, --asana <project>)',
        );
        return;
      }
      const failed: string[] = [];
      for (const project of linked) {
        if (project.github) {
          const source = githubSource(ctx, project);
          const report = (await source.sync?.()) ?? { ok: false as const, error: 'no sync' };
          if (!report.ok) {
            failed.push(`${project.key}: ${report.error}`);
          } else {
            const { tickets: count, pullRequests, warnings } = report.value;
            ctx.io.out(
              `${project.key}: ${String(count)} issue(s) and ${String(pullRequests)} pull request(s) read from ${project.github.repo}.`,
            );
            for (const warning of warnings) ctx.io.out(`Warning: ${warning}`);
          }
        }
        if (project.tracker) {
          const link = project.tracker;
          const report = (await trackerSource(ctx, project).sync?.()) ?? {
            ok: false as const,
            error: 'no sync',
          };
          if (!report.ok) {
            const name = SOURCE_NAMES[link.service] ?? link.service;
            failed.push(
              `${project.key}: ${report.error}\n  Is the ${name} server registered and signed in, in ${ctx.trackerFolder}? dranops doctor checks it.`,
            );
          } else {
            ctx.io.out(
              `${project.key}: ${String(report.value.tickets)} ticket(s) read from ${trackerName(link)}.`,
            );
            for (const warning of report.value.warnings) ctx.io.out(`Warning: ${warning}`);
          }
        }
      }
      if (failed.length > 0) {
        throw new CommandError(
          `${failed.join('\n')}\nThe tickets shown stay as last synced; nothing was read as empty.`,
        );
      }
      return;
    }
    case 'show': {
      const ticket = target();
      const links = await linksOf(ctx, ticket, projects);
      if (values.json) {
        ctx.io.out(json({ ...ticket, ...links }));
        return;
      }
      ctx.io.out(`${ticket.ref.id}  ${ticket.title}`);
      ctx.io.out(`  state     ${ticket.state}`);
      ctx.io.out(`  projects  ${projectKeys(ticket, projects)}`);
      if (ticket.ref.source !== 'local') {
        const name = SOURCE_NAMES[ticket.ref.source] ?? ticket.ref.source;
        const gone = isDetachedTicket(ticket, projects)
          ? ' (no longer read: no project links it)'
          : '';
        ctx.io.out(`  source    ${name}${ticket.url ? ` ${ticket.url}` : ''}${gone}`);
        if ((ticket.labels ?? []).length > 0) {
          ctx.io.out(`  labels    ${(ticket.labels ?? []).join(', ')}`);
        }
        if ((ticket.assignees ?? []).length > 0) {
          ctx.io.out(`  assigned  ${(ticket.assignees ?? []).join(', ')}`);
        }
        if (ticket.milestone !== undefined) ctx.io.out(`  cycle     ${ticket.milestone}`);
      }
      ctx.io.out(`  updated   ${ticket.updatedAt}`);
      for (const line of describeLinks(links)) ctx.io.out(line);
      if (ticket.body !== '') {
        ctx.io.out('');
        for (const line of ticket.body.split(/\r?\n/)) ctx.io.out(`  ${line}`);
      }
      const notes = notesFor(await loadOrFail(ctx.store, notesSpec), { ticket: ticket.ref.id });
      if (notes.length > 0) {
        ctx.io.out('');
        ctx.io.out('  notes');
        for (const note of notes) {
          for (const line of note.text.split(/\r?\n/)) ctx.io.out(`    ${line}`);
        }
      }
      return;
    }
    case 'edit': {
      const changes: TicketChanges = {
        ...(values.title !== undefined ? { title: values.title } : {}),
        ...(values.body !== undefined ? { body: values.body } : {}),
        ...(values['add-project'] ? { addProjects: values['add-project'] } : {}),
        ...(values['remove-project'] ? { removeProjects: values['remove-project'] } : {}),
      };
      if (Object.keys(changes).length === 0) throw new UsageError('ticket edit needs a change');
      await save(changes, (t) => `Updated ${t.ref.id}.`);
      return;
    }
    case 'close':
      await setState('closed', 'Closed');
      return;
    case 'reopen':
      await setState('open', 'Reopened');
      return;
    default:
      throw new UsageError(sub === undefined ? 'ticket needs a subcommand' : `Unknown: ${sub}`);
  }
}
