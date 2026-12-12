import { parseArgs } from 'node:util';

import {
  addTicket,
  editTicket,
  findProject,
  findTicket,
  projectsSpec,
  replaceTicket,
  ticketsSpec,
  type Project,
  type Ticket,
  type TicketChanges,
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

export const TICKET_USAGE = [
  'dranops ticket add --project <p> [--project <p2>] --title <title> [--body <text>]',
  'dranops ticket list [--project <p>] [--state open|closed|all] [--json]',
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

export async function ticketCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      project: { type: 'string', multiple: true },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string', default: 'open' },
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
      if (state !== 'open' && state !== 'closed' && state !== 'all') {
        throw new UsageError('--state is open, closed or all');
      }
      let shown = tickets.filter((t) => state === 'all' || t.state === state);
      for (const ref of values.project ?? []) {
        const project = findProject(projects, ref);
        if (!project) throw new CommandError(`No project "${ref}".`);
        shown = shown.filter((t) => t.projectIds.includes(project.id));
      }
      if (values.json) {
        ctx.io.out(json(shown));
        return;
      }
      if (shown.length === 0) {
        ctx.io.out('No tickets.');
        return;
      }
      const rows = shown.map((t) => [t.ref.id, t.state, projectKeys(t, projects), t.title]);
      for (const line of table(['ID', 'STATE', 'PROJECTS', 'TITLE'], rows)) ctx.io.out(line);
      return;
    }
    case 'show': {
      const ticket = target();
      if (values.json) {
        ctx.io.out(json(ticket));
        return;
      }
      ctx.io.out(`${ticket.ref.id}  ${ticket.title}`);
      ctx.io.out(`  state     ${ticket.state}`);
      ctx.io.out(`  projects  ${projectKeys(ticket, projects)}`);
      ctx.io.out(`  updated   ${ticket.updatedAt}`);
      if (ticket.body !== '') {
        ctx.io.out('');
        for (const line of ticket.body.split(/\r?\n/)) ctx.io.out(`  ${line}`);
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
      await save({ state: 'closed' }, (t) => `Closed ${t.ref.id}.`);
      return;
    case 'reopen':
      await save({ state: 'open' }, (t) => `Reopened ${t.ref.id}.`);
      return;
    default:
      throw new UsageError(sub === undefined ? 'ticket needs a subcommand' : `Unknown: ${sub}`);
  }
}
