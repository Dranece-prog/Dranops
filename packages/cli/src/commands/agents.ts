// `dranops agent`: the agent CLI's agent definitions, the user's and each
// project's. A definition is created only where none exists, and changed only
// on an explicit `agent edit`.

import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  agentFileName,
  checkAgentName,
  parseAgentFile,
  ROLE_MODELS,
  writeAgentFile,
  type AgentFile,
} from '@dranops/agent-claude';
import {
  findProject,
  HOST,
  missingAgents,
  PROJECT_MANAGER,
  projectsSpec,
  ROLE_AGENTS,
  roleDefinition,
  toWslUnc,
  type AgentDefinition,
  type CoordinatorRole,
  type DefinitionPlace,
  type Environment,
  type KnownAgent,
  type LaunchAgent,
  type Project,
} from '@dranops/core';

import { CommandError, loadOrFail, UsageError, type Context } from '../context.js';
import { loadSettings } from './config.js';

export const AGENT_USAGE = [
  'dranops agent list [--project <key|name>] [--json]',
  'dranops agent show <name> [--project <key|name>]',
  'dranops agent create <name> [--project <key|name> [--folder <part>]] --description <text>',
  '                    (--prompt <text>|--prompt-file <file>) [--tools <a,b>] [--model <model>]',
  'dranops agent create <name> --proposed [--project <key|name>]',
  'dranops agent edit <name> [--project <key|name>] [--description <text>] [--prompt <text>|--prompt-file <file>]',
  '                  [--tools <a,b>] [--model <model>]',
  'dranops agent proposals [--project <key|name>] [--json]',
];

/** A definition read from its folder, or why the agent CLI skips the file. */
type Read =
  | (KnownAgent & { readonly text: string; readonly kept: AgentFile['kept'] })
  | { readonly place: DefinitionPlace; readonly file: string; readonly skipped: string };

interface Place {
  readonly place: DefinitionPlace;
  readonly label: string;
  /** As this machine reads it; undefined when it cannot be read now. */
  readonly folder: string | undefined;
  /** Why the folder cannot be read. */
  readonly unreadable?: string;
  /** `--project <key>` for the commands it prints. */
  readonly option: string;
}

const join = (folder: string, ...parts: string[]) =>
  folder.startsWith('\\\\') ? path.win32.join(folder, ...parts) : path.join(folder, ...parts);

async function userPlace(ctx: Context): Promise<Place> {
  return {
    place: { kind: 'user', environment: HOST },
    label: 'user',
    folder: await ctx.definitions.userFolder(HOST),
    option: '',
  };
}

async function projectPlace(ctx: Context, project: Project): Promise<Place> {
  const base = {
    place: { kind: 'project', projectId: project.id } as const,
    label: project.key,
    option: ` --project ${project.key}`,
  };
  const { environment } = project;
  if (environment.kind === 'host') {
    return { ...base, folder: join(project.path, '.claude', 'agents') };
  }
  if (!(await ctx.runningDistros()).includes(environment.distro)) {
    return {
      ...base,
      folder: undefined,
      unreadable: `${environment.distro} is stopped: its agents are read once it runs.`,
    };
  }
  const root = toWslUnc({ distro: environment.distro, linuxPath: project.path });
  return { ...base, folder: join(root, '.claude', 'agents') };
}

/** The definitions the agent CLI would take from a folder; the files it skips are left out. */
async function definitionsIn(ctx: Context, folder: string): Promise<AgentDefinition[]> {
  const files = await ctx.definitions.list(folder);
  return files.flatMap(({ text }) => {
    const parsed = parseAgentFile(text);
    return parsed.ok ? [parsed.value.definition] : [];
  });
}

/** The project agents of a folder (its `.claude/agents`), read on its side. */
function folderAgents(
  ctx: Context,
  environment: Environment,
  folder: string,
): Promise<AgentDefinition[]> {
  const root =
    environment.kind === 'host'
      ? folder
      : toWslUnc({ distro: environment.distro, linuxPath: folder });
  return definitionsIn(ctx, join(root, '.claude', 'agents'));
}

/**
 * The agent a session runs as: the one asked for; on a ticket's full job, the
 * project manager when the user or the project has one; else none.
 */
export async function sessionAgent(
  ctx: Context,
  input: {
    readonly asked: string | undefined;
    readonly declined: boolean;
    readonly onTicket: boolean;
    readonly fullJob: boolean;
    /** The side the agent CLI runs on: its user agents are there. */
    readonly side: Environment;
    readonly project: Project | undefined;
  },
): Promise<string | undefined> {
  if (input.asked !== undefined) return input.asked;
  if (input.declined || !input.onTicket || !input.fullJob) return undefined;
  const userFolder = await ctx.definitions.userFolder(input.side);
  const known = [
    ...(userFolder !== undefined ? await definitionsIn(ctx, userFolder) : []),
    ...(input.project
      ? await folderAgents(ctx, input.project.environment, input.project.path)
      : []),
  ];
  return known.some((d) => d.name === PROJECT_MANAGER) ? PROJECT_MANAGER : undefined;
}

/**
 * The definition a session of a coordinating role is given at launch: the
 * role's own, unless the user has a definition of that name on the Windows
 * side, where these sessions run. The agent CLI forgets definitions given at
 * launch, so a resume gives it again.
 */
export async function roleAgents(
  ctx: Context,
  role: CoordinatorRole,
): Promise<Record<string, LaunchAgent> | undefined> {
  const name = ROLE_AGENTS[role];
  const userFolder = await ctx.definitions.userFolder(HOST);
  const own = userFolder !== undefined ? await definitionsIn(ctx, userFolder) : [];
  if (own.some((d) => d.name === name)) return undefined;
  const { language } = await loadSettings(ctx);
  const { description, prompt, model } = roleDefinition(role, language, ROLE_MODELS[role]);
  return { [name]: { description, prompt, ...(model !== undefined ? { model } : {}) } };
}

/** The names of the agents a session on this side, in these projects, can run as. */
export async function definedAgentNames(
  ctx: Context,
  side: Environment,
  projects: readonly Project[],
): Promise<string[]> {
  const userFolder = await ctx.definitions.userFolder(side);
  const names = [
    ...(userFolder !== undefined ? await definitionsIn(ctx, userFolder) : []),
    ...(await Promise.all(projects.map((p) => folderAgents(ctx, p.environment, p.path)))).flat(),
  ].map((d) => d.name);
  return [...new Set(names)];
}

/**
 * The projects' agents a session would not see: the agent CLI reads the agents
 * of its working folder only, so a worktree misses the project folder's
 * untracked ones, and the other projects of a ticket are out of sight. The
 * working folder's own agents, and the user's, it reads itself.
 */
export async function unseenAgents(
  ctx: Context,
  folders: readonly { readonly project: Project; readonly path: string }[],
): Promise<Record<string, LaunchAgent> | undefined> {
  const [main] = folders;
  if (!main) return undefined;
  const inSight = new Set(
    (await folderAgents(ctx, main.project.environment, main.path)).map((d) => d.name),
  );
  const unseen: Record<string, LaunchAgent> = {};
  for (const { project } of folders) {
    for (const d of await folderAgents(ctx, project.environment, project.path)) {
      if (inSight.has(d.name) || d.name in unseen) continue;
      unseen[d.name] = {
        description: d.description,
        prompt: d.prompt,
        ...(d.tools !== undefined ? { tools: d.tools } : {}),
        ...(d.model !== undefined ? { model: d.model } : {}),
      };
    }
  }
  return Object.keys(unseen).length > 0 ? unseen : undefined;
}

async function readPlace(ctx: Context, place: Place): Promise<Read[]> {
  if (place.folder === undefined) return [];
  const files = await ctx.definitions.list(place.folder);
  return files.map(({ file, text }) => {
    const parsed = parseAgentFile(text);
    return parsed.ok
      ? {
          place: place.place,
          file,
          text,
          definition: parsed.value.definition,
          kept: parsed.value.kept,
        }
      : { place: place.place, file, skipped: parsed.error };
  });
}

const isKnown = (read: Read): read is Exclude<Read, { skipped: string }> => !('skipped' in read);

async function places(ctx: Context, projectRef: string | undefined): Promise<Place[]> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  if (projectRef !== undefined) {
    const project = findProject(projects, projectRef);
    if (!project) throw new CommandError(`No project "${projectRef}".`);
    return [await projectPlace(ctx, project)];
  }
  return [await userPlace(ctx), ...(await Promise.all(projects.map((p) => projectPlace(ctx, p))))];
}

/** The place one definition goes to: a project's, or the user's. */
async function onePlace(ctx: Context, projectRef: string | undefined): Promise<Place> {
  const [place] = projectRef !== undefined ? await places(ctx, projectRef) : [await userPlace(ctx)];
  if (place === undefined) throw new CommandError('No place for agents.');
  if (place.folder === undefined) throw new CommandError(place.unreadable ?? 'Unreadable.');
  return place;
}

function summary(definition: AgentDefinition): string {
  const notes = [
    ...(definition.folder !== undefined ? [`part: ${definition.folder}`] : []),
    ...(definition.model !== undefined ? [definition.model] : []),
  ];
  return `${definition.name}  ${definition.description}${notes.length > 0 ? `  (${notes.join(', ')})` : ''}`;
}

/** What the desktop app reads: each place with its definitions and skipped files. */
async function listJson(ctx: Context, projectRef: string | undefined): Promise<void> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const out = [];
  for (const place of await places(ctx, projectRef)) {
    const reads = await readPlace(ctx, place);
    const where = place.place;
    out.push({
      label: place.label,
      ...(where.kind === 'project'
        ? { project: projects.find((p) => p.id === where.projectId)?.key ?? place.label }
        : {}),
      ...(place.unreadable !== undefined ? { unreadable: place.unreadable } : {}),
      agents: reads.filter(isKnown).map((r) => ({ ...r.definition, file: r.file })),
      skipped: reads.flatMap((r) => (isKnown(r) ? [] : [{ file: r.file, reason: r.skipped }])),
    });
  }
  ctx.io.out(JSON.stringify({ places: out }, null, 2));
}

async function list(ctx: Context, projectRef: string | undefined): Promise<void> {
  for (const place of await places(ctx, projectRef)) {
    ctx.io.out(place.label);
    if (place.unreadable !== undefined) {
      ctx.io.out(`  ${place.unreadable}`);
      continue;
    }
    const reads = await readPlace(ctx, place);
    if (reads.length === 0) ctx.io.out('  (none)');
    for (const read of reads.filter(isKnown)) ctx.io.out(`  ${summary(read.definition)}`);
    for (const read of reads) {
      if (!isKnown(read)) ctx.io.out(`  ${read.file} is skipped by the agent CLI: ${read.skipped}`);
    }
  }
}

const notFound = (name: string, place: Place) =>
  new CommandError(
    place.place.kind === 'user'
      ? `No agent ${name} among the user's agents.`
      : `No agent ${name} in ${place.label}.`,
  );

async function find(ctx: Context, name: string, place: Place) {
  const found = (await readPlace(ctx, place))
    .filter(isKnown)
    .find((r) => r.definition.name === name);
  if (!found) throw notFound(name, place);
  return found;
}

async function show(ctx: Context, name: string, projectRef: string | undefined): Promise<void> {
  const { definition, file } = await find(ctx, name, await onePlace(ctx, projectRef));
  ctx.io.out(`${definition.name}  ${definition.description}`);
  ctx.io.out(`  file    ${file}`);
  if (definition.folder !== undefined) ctx.io.out(`  part    ${definition.folder}`);
  if (definition.tools !== undefined) ctx.io.out(`  tools   ${definition.tools.join(', ')}`);
  if (definition.model !== undefined) ctx.io.out(`  model   ${definition.model}`);
  ctx.io.out('');
  for (const line of definition.prompt.split('\n')) ctx.io.out(line === '' ? '' : `  ${line}`);
}

interface Options {
  readonly project?: string;
  readonly folder?: string;
  readonly description?: string;
  readonly prompt?: string;
  readonly 'prompt-file'?: string;
  readonly tools?: string;
  readonly model?: string;
  readonly proposed?: boolean;
}

async function promptOf(ctx: Context, values: Options): Promise<string | undefined> {
  if (values.prompt !== undefined && values['prompt-file'] !== undefined) {
    throw new UsageError('give --prompt or --prompt-file, not both');
  }
  if (values['prompt-file'] === undefined) return values.prompt;
  const text = await ctx.definitions.read(values['prompt-file']);
  if (text === undefined) throw new CommandError(`Cannot read ${values['prompt-file']}.`);
  return text.trim();
}

const toolsOf = (text: string | undefined) =>
  text
    ?.split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');

/** Every definition Dranops can read now: the user's and each project's. */
async function allKnown(ctx: Context): Promise<KnownAgent[]> {
  const reads = await Promise.all((await places(ctx, undefined)).map((p) => readPlace(ctx, p)));
  return reads.flat().filter(isKnown);
}

async function create(ctx: Context, name: string, values: Options): Promise<void> {
  if (values.folder !== undefined && values.project === undefined) {
    throw new UsageError('--folder names a part of a project: give --project too');
  }
  const problem = checkAgentName(name);
  if (problem !== undefined) throw new CommandError(problem);
  const place = await onePlace(ctx, values.project);
  let definition: AgentDefinition;
  if (values.proposed === true) {
    const projects = await loadOrFail(ctx.store, projectsSpec);
    const { language } = await loadSettings(ctx);
    const proposal = missingAgents(projects, await allKnown(ctx), language, ROLE_MODELS).find(
      (p) => p.definition.name === name && samePlace(p.place, place.place),
    );
    if (!proposal)
      throw new CommandError(
        `Nothing named ${name} is proposed there: see "dranops agent proposals".`,
      );
    definition = proposal.definition;
  } else {
    const prompt = await promptOf(ctx, values);
    if (values.description === undefined || prompt === undefined) {
      throw new UsageError('agent create needs --description and --prompt (or --prompt-file)');
    }
    const tools = toolsOf(values.tools);
    definition = {
      name,
      description: values.description,
      prompt,
      ...(tools !== undefined ? { tools } : {}),
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(values.folder !== undefined ? { folder: values.folder } : {}),
    };
  }
  const exists = (await readPlace(ctx, place))
    .filter(isKnown)
    .some((r) => r.definition.name === name);
  if (exists) {
    const who = place.place.kind === 'user' ? 'You have' : `${place.label} has`;
    throw new CommandError(
      `${who} an agent ${name} already: change it with "dranops agent edit ${name}${place.option}".`,
    );
  }
  const file = join(place.folder ?? '', agentFileName(name));
  const written = await ctx.definitions.create(file, writeAgentFile(definition));
  if (!written.ok) throw new CommandError(written.error);
  ctx.io.out(`Created ${name} in ${file}.`);
}

const samePlace = (a: DefinitionPlace, b: DefinitionPlace) =>
  a.kind === 'user' ? b.kind === 'user' : b.kind === 'project' && a.projectId === b.projectId;

async function edit(ctx: Context, name: string, values: Options): Promise<void> {
  const prompt = await promptOf(ctx, values);
  const tools = toolsOf(values.tools);
  if (
    values.description === undefined &&
    prompt === undefined &&
    tools === undefined &&
    values.model === undefined
  ) {
    throw new CommandError(
      'Nothing to change: give --description, --prompt, --prompt-file, --tools or --model.',
    );
  }
  const found = await find(ctx, name, await onePlace(ctx, values.project));
  const definition: AgentDefinition = {
    ...found.definition,
    ...(values.description !== undefined ? { description: values.description } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(values.model !== undefined ? { model: values.model } : {}),
  };
  const written = await ctx.definitions.replace(
    found.file,
    found.text,
    writeAgentFile(definition, found.kept),
  );
  if (!written.ok) throw new CommandError(written.error);
  ctx.io.out(`Changed ${name} in ${found.file}.`);
}

async function proposals(
  ctx: Context,
  projectRef: string | undefined,
  asJson: boolean,
): Promise<void> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const { language } = await loadSettings(ctx);
  let found = missingAgents(projects, await allKnown(ctx), language, ROLE_MODELS);
  let only: Project | undefined;
  if (projectRef !== undefined) {
    only = findProject(projects, projectRef);
    if (!only) throw new CommandError(`No project "${projectRef}".`);
    const id = only.id;
    found = found.filter((p) => p.place.kind === 'project' && p.place.projectId === id);
  }
  const keyOf = (id: string) => projects.find((x) => x.id === id)?.key ?? '(removed)';
  if (asJson) {
    const out = found.map((p) => ({
      ...(p.place.kind === 'project' ? { project: keyOf(p.place.projectId) } : {}),
      reason: p.reason,
      ...p.definition,
    }));
    ctx.io.out(JSON.stringify(out, null, 2));
    return;
  }
  if (found.length === 0) {
    ctx.io.out(only ? `Nothing to propose for ${only.key}.` : 'Nothing to propose.');
    return;
  }
  for (const p of found) {
    const place = p.place;
    const label = place.kind === 'user' ? 'user' : keyOf(place.projectId);
    ctx.io.out(`${label}  ${p.definition.name}  ${p.definition.description}`);
  }
  ctx.io.out('Create one with: dranops agent create <name> --proposed [--project <key>]');
}

export async function agentCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      folder: { type: 'string' },
      description: { type: 'string' },
      prompt: { type: 'string' },
      'prompt-file': { type: 'string' },
      tools: { type: 'string' },
      model: { type: 'string' },
      proposed: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const [name] = positionals;
  switch (sub) {
    case 'list':
      return values.json === true ? listJson(ctx, values.project) : list(ctx, values.project);
    case 'proposals':
      return proposals(ctx, values.project, values.json === true);
    case 'show':
      if (name === undefined) throw new UsageError('agent show needs a name');
      return show(ctx, name, values.project);
    case 'create':
      if (name === undefined) throw new UsageError('agent create needs a name');
      return create(ctx, name, values);
    case 'edit':
      if (name === undefined) throw new UsageError('agent edit needs a name');
      return edit(ctx, name, values);
    default:
      throw new UsageError(`unknown agent command "${sub ?? ''}"`);
  }
}
