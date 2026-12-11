import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  addProject,
  findProject,
  formatEnvironment,
  HOST,
  projectsSpec,
  removeProject,
  ticketsSpec,
  type Project,
} from '@dranops/core';

import { CommandError, loadOrFail, unwrap, UsageError, type Context } from '../context.js';
import { json, table } from '../format.js';

export const PROJECT_USAGE = [
  'dranops project add <folder> [--name <name>] [--key <KEY>]',
  'dranops project list [--json]',
  'dranops project show <key|name> [--json]',
  'dranops project remove <key|name> [--force]',
];

function describe(p: Project): string[] {
  return [
    `${p.key}  ${p.name}`,
    `  environment  ${formatEnvironment(p.environment)}`,
    `  path         ${p.path}`,
    `  base branch  ${p.baseBranch ?? '(unknown)'}`,
    `  created      ${p.createdAt}`,
  ];
}

export async function projectCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      key: { type: 'string' },
      json: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  const projects = await loadOrFail(ctx.store, projectsSpec);

  switch (sub) {
    case 'add': {
      const [given] = positionals;
      if (given === undefined) throw new UsageError('project add needs a folder');
      const folder = await ctx.existingFolder(given);
      if (folder === undefined) throw new CommandError(`Not a folder: ${given}`);
      const root = (await ctx.git.root(folder)) ?? folder;
      const baseBranch = await ctx.git.baseBranch(root);
      const project = unwrap(
        addProject(
          projects,
          {
            name: values.name ?? path.basename(root),
            path: root,
            environment: HOST,
            ...(values.key !== undefined ? { key: values.key } : {}),
            ...(baseBranch !== undefined ? { baseBranch } : {}),
          },
          { id: ctx.newId(), now: ctx.now(), rules: ctx.rules },
        ),
      );
      await ctx.store.save(projectsSpec, [...projects, project]);
      if (root !== folder) ctx.io.out(`Using the repository root: ${root}`);
      ctx.io.out(`Added project ${project.key} (${project.name}).`);
      return;
    }
    case 'list': {
      if (values.json) {
        ctx.io.out(json(projects));
        return;
      }
      if (projects.length === 0) {
        ctx.io.out('No projects yet. Add one with: dranops project add <folder>');
        return;
      }
      const rows = projects.map((p) => [p.key, p.name, formatEnvironment(p.environment), p.path]);
      for (const line of table(['KEY', 'NAME', 'ENV', 'PATH'], rows)) ctx.io.out(line);
      return;
    }
    case 'show': {
      const [ref] = positionals;
      if (ref === undefined) throw new UsageError('project show needs a key or name');
      const project = findProject(projects, ref);
      if (!project) throw new CommandError(`No project "${ref}".`);
      if (values.json) ctx.io.out(json(project));
      else for (const line of describe(project)) ctx.io.out(line);
      return;
    }
    case 'remove': {
      const [ref] = positionals;
      if (ref === undefined) throw new UsageError('project remove needs a key or name');
      const tickets = await loadOrFail(ctx.store, ticketsSpec);
      const { removed, remaining } = unwrap(removeProject(projects, tickets, ref, values.force));
      await ctx.store.save(projectsSpec, remaining);
      ctx.io.out(`Removed project ${removed.key} (${removed.name}).`);
      return;
    }
    default:
      throw new UsageError(sub === undefined ? 'project needs a subcommand' : `Unknown: ${sub}`);
  }
}
