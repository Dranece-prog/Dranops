import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  addProject,
  findProject,
  formatEnvironment,
  HOST,
  parseAgentSide,
  parseWslUnc,
  projectsSpec,
  removeProject,
  ticketsSpec,
  toWslUnc,
  wsl,
  type AgentSide,
  type Location,
  type Project,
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
import { UNC_GIT_NOTE, UNC_WRITE_NOTE } from './instances.js';

export const PROJECT_USAGE = [
  'dranops project add <folder> [--name <name>] [--key <KEY>]',
  'dranops project add --wsl <distro> <linux-path> [--name <name>] [--key <KEY>] [--agent-side windows|wsl]',
  'dranops project set <key|name> --agent-side windows|wsl|auto',
  'dranops project list [--json]',
  'dranops project show <key|name> [--json]',
  'dranops project remove <key|name> [--force]',
  'dranops fetch <key|name>',
];

function describe(p: Project): string[] {
  return [
    `${p.key}  ${p.name}`,
    `  environment  ${formatEnvironment(p.environment)}`,
    `  path         ${p.path}`,
    `  base branch  ${p.baseBranch ?? '(unknown)'}`,
    ...(p.environment.kind === 'wsl'
      ? [`  agent side   ${p.agentSide ?? "auto (the distribution's agent CLI if it has one)"}`]
      : []),
    `  created      ${p.createdAt}`,
  ];
}

/**
 * The folder to register and its environment. A WSL folder is given as a UNC
 * path or with --wsl; its distribution must be running (Dranops never starts one).
 */
async function resolveFolder(
  given: string,
  distroOption: string | undefined,
  ctx: Context,
): Promise<Location> {
  const unc = parseWslUnc(given);
  if (distroOption === undefined && unc === undefined) {
    const folder = await ctx.existingFolder(given);
    if (folder === undefined) throw new CommandError(`Not a folder: ${given}`);
    return { environment: HOST, path: folder };
  }
  if (distroOption !== undefined && unc !== undefined) {
    throw new UsageError('give either a UNC path or --wsl <distro> <linux-path>, not both');
  }
  const wanted = distroOption ?? unc?.distro ?? '';
  const linuxPath = unc?.linuxPath ?? given;
  if (!linuxPath.startsWith('/')) {
    throw new UsageError('with --wsl, give an absolute Linux path, e.g. /home/user/app');
  }
  const running = await ctx.runningDistros();
  const distro = running.find((d) => d.toLowerCase() === wanted.toLowerCase());
  if (distro === undefined) {
    throw new CommandError(
      `The WSL distribution "${wanted}" is not running. Start it (wsl -d ${wanted}) and try again.`,
    );
  }
  const folder = await ctx.existingFolder(toWslUnc({ distro, linuxPath }));
  if (folder === undefined) throw new CommandError(`Not a folder in ${distro}: ${linuxPath}`);
  return { environment: wsl(distro), path: linuxPath.replace(/(.)\/+$/, '$1') };
}

/** `auto` (allowed by `set`) gives undefined: decided at each start. */
function chosenSide(text: string, allowAuto: boolean): AgentSide | undefined {
  if (allowAuto && text.toLowerCase() === 'auto') return undefined;
  const side = parseAgentSide(text);
  if (side === undefined) {
    throw new UsageError(`--agent-side is windows or wsl${allowAuto ? ' or auto' : ''}`);
  }
  return side;
}

export async function fetchCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [ref] = positionals;
  if (ref === undefined) throw new UsageError('fetch needs a project key or name');
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const project = findProject(projects, ref);
  if (!project) throw new CommandError(`No project "${ref}".`);
  const fetched = await ctx.git(project.environment).fetch(project.path);
  if (!fetched.ok) throw new CommandError(fetched.error);
  ctx.io.out(`Fetched origin for ${project.key}.`);
}

export async function projectCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      wsl: { type: 'string' },
      key: { type: 'string' },
      json: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'agent-side': { type: 'string' },
    },
  });
  const sideOption = values['agent-side'];
  const projects = await loadOrFail(ctx.store, projectsSpec);

  switch (sub) {
    case 'add': {
      const [given] = positionals;
      if (given === undefined) throw new UsageError('project add needs a folder');
      const target = await resolveFolder(given, values.wsl, ctx);
      const agentSide = sideOption === undefined ? undefined : chosenSide(sideOption, false);
      if (agentSide !== undefined && target.environment.kind !== 'wsl') {
        throw new UsageError('--agent-side is for WSL projects');
      }
      const git = ctx.git(target.environment);
      const root = (await git.root(target.path)) ?? target.path;
      const baseBranch = await git.baseBranch(root);
      const base =
        target.environment.kind === 'wsl' ? path.posix.basename(root) : path.basename(root);
      let project: Project | undefined;
      await updateOrFail(ctx.store, projectsSpec, (fresh) => {
        const created = unwrap(
          addProject(
            fresh,
            {
              name: values.name ?? (base || root),
              path: root,
              environment: target.environment,
              ...(values.key !== undefined ? { key: values.key } : {}),
              ...(baseBranch !== undefined ? { baseBranch } : {}),
            },
            { id: ctx.newId(), now: ctx.now(), rules: ctx.rules },
          ),
        );
        project = agentSide !== undefined ? { ...created, agentSide } : created;
        return [...fresh, project];
      });
      if (!project) return;
      if (root !== target.path) ctx.io.out(`Using the repository root: ${root}`);
      const where =
        target.environment.kind === 'wsl' ? ` in ${formatEnvironment(target.environment)}` : '';
      ctx.io.out(`Added project ${project.key} (${project.name})${where}.`);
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
    case 'set': {
      const [ref] = positionals;
      if (ref === undefined) throw new UsageError('project set needs a key or name');
      if (sideOption === undefined) throw new UsageError('project set needs --agent-side');
      const project = findProject(projects, ref);
      if (!project) throw new CommandError(`No project "${ref}".`);
      if (project.environment.kind !== 'wsl') {
        throw new CommandError(
          `${project.key} is not a WSL project: its agent CLI runs on Windows.`,
        );
      }
      const side = chosenSide(sideOption, true);
      await updateOrFail(ctx.store, projectsSpec, (fresh) =>
        fresh.map((p) => {
          if (p.id !== project.id) return p;
          const changed: { -readonly [K in keyof Project]: Project[K] } = { ...p };
          if (side === undefined) delete changed.agentSide;
          else changed.agentSide = side;
          return changed;
        }),
      );
      ctx.io.out(`${project.key}: agent side ${side ?? 'auto'}.`);
      if (side === 'windows') {
        ctx.io.out(UNC_GIT_NOTE);
        ctx.io.out(UNC_WRITE_NOTE);
      }
      return;
    }
    case 'remove': {
      const [ref] = positionals;
      if (ref === undefined) throw new UsageError('project remove needs a key or name');
      const tickets = await loadOrFail(ctx.store, ticketsSpec);
      let gone: Project | undefined;
      await updateOrFail(ctx.store, projectsSpec, (fresh) => {
        const { removed, remaining } = unwrap(removeProject(fresh, tickets, ref, values.force));
        gone = removed;
        return remaining;
      });
      if (gone) ctx.io.out(`Removed project ${gone.key} (${gone.name}).`);
      return;
    }
    default:
      throw new UsageError(sub === undefined ? 'project needs a subcommand' : `Unknown: ${sub}`);
  }
}
