import { parseArgs } from 'node:util';

import { parseAgentFile } from '@dranops/agent-claude';

import {
  checkText,
  checkVerification,
  formatEnvironment,
  hookVerification,
  HOST,
  parseVersion,
  projectsSpec,
  recordVerified,
  ROLE_AGENTS,
  setupChecks,
  trackerServerState,
  type Result,
  verifiedSpec,
  wsl,
  type Environment,
  type Project,
  type ProjectFindings,
  type RoleFindings,
  type SetupCheck,
  type SetupFindings,
  type VerifiedVersion,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  updateOrFail,
  type Context,
  type WslAgentFound,
} from '../context.js';
import { folderExists, MIN_HOOK_NODE, wslTools } from './instances.js';

export const DOCTOR_USAGE = ['dranops doctor [--verify] [--json]'];

const VERIFY_PROMPT = 'Reply with the single word: ok';

/** What one side (this machine, or a distribution) has to run sessions. */
interface Inspection {
  readonly side: string;
  readonly environment: Environment;
  readonly found?: WslAgentFound;
  readonly agent?: { readonly path: string; readonly version?: string };
  readonly git?: string;
  /** Text shown for Node.js, and whether it is recent enough for the hooks. */
  readonly node?: { readonly text: string; readonly recent: boolean; readonly version?: string };
}

const major = (version: string): number => Number(version.split('.')[0]);

async function inspect(ctx: Context, environment: Environment): Promise<Inspection> {
  const side = formatEnvironment(environment);
  if (environment.kind === 'host') {
    const version = ctx.tools.hostNode;
    const agent = await ctx.tools.agent(environment);
    const git = await ctx.tools.git(environment);
    return {
      side,
      environment,
      ...(agent ? { agent } : {}),
      ...(git !== undefined ? { git } : {}),
      node: { text: version, recent: major(version) >= MIN_HOOK_NODE, version },
    };
  }
  const found = await ctx.wslAgent(environment.distro);
  const agent =
    found?.agent !== undefined ? await ctx.tools.agent(environment, found.agent) : undefined;
  const git = await ctx.tools.git(environment);
  const node =
    found?.node !== undefined
      ? {
          text: `${found.nodeMajor === undefined ? '?' : String(found.nodeMajor)} (${found.node})`,
          recent: (found.nodeMajor ?? 0) >= MIN_HOOK_NODE,
        }
      : undefined;
  return {
    side,
    environment,
    ...(found ? { found } : {}),
    ...(agent ? { agent } : {}),
    ...(git !== undefined ? { git } : {}),
    ...(node ? { node } : {}),
  };
}

const row = (label: string, status: string, text: string): string =>
  `  ${label.padEnd(9)}  ${status.padEnd(7)}  ${text}`;

const LABELS: Readonly<Record<string, string>> = {
  agent: 'agent CLI',
  git: 'git',
  node: 'Node.js',
  hooks: 'hooks',
  gh: 'gh',
};

/** The word of the second column: the state, or what to do about it. */
function statusWord(check: SetupCheck): string {
  switch (check.code) {
    case 'node.old':
      return 'old';
    case 'hooks.changed':
    case 'hooks.never':
      return 'verify';
    case 'hooks.unknown':
      return '-';
    default:
      return check.state;
  }
}

const HEADINGS: Readonly<Record<string, string>> = {
  github: 'GitHub',
  projects: 'projects',
  roles: 'roles',
  tickets: 'tickets',
};

/** The checks as text: one heading per side, then one per area. */
function render(checks: readonly SetupCheck[]): string[] {
  const lines: string[] = [];
  let heading: string | undefined;
  for (const check of checks) {
    const next = check.area === 'tools' ? (check.side ?? 'host') : (HEADINGS[check.area] ?? '');
    if (next !== heading) {
      lines.push(next);
      heading = next;
    }
    if (check.code === 'distro.stopped') lines.push(`  ${checkText(check)}`);
    else
      lines.push(row(LABELS[check.subject] ?? check.subject, statusWord(check), checkText(check)));
  }
  return lines;
}

function sideFindings(inspection: Inspection, records: readonly VerifiedVersion[]) {
  const { environment, agent, git, node } = inspection;
  return {
    side: inspection.side,
    ...(environment.kind === 'wsl' ? { distro: environment.distro } : {}),
    ...(agent ? { agent } : {}),
    ...(git !== undefined ? { git } : {}),
    ...(node ? { node: { text: node.text, recent: node.recent } } : {}),
    hooks: hookVerification(inspection.side, agent?.version, records),
  };
}

/** gh on this machine, and whether it is signed in: read from its configuration, offline. */
async function ghFindings(ctx: Context): Promise<SetupFindings['gh']> {
  const version = await ctx.gh(HOST, ['--version']);
  if (!version.ok) return { found: false };
  const user = await ctx.gh(HOST, ['config', 'get', '-h', 'github.com', 'user']);
  const parsed = parseVersion(version.value.out);
  return {
    found: true,
    ...(parsed !== undefined ? { version: parsed } : {}),
    signedIn: user.ok && user.value.out.trim() !== '',
  };
}

async function projectFindings(
  ctx: Context,
  project: Project,
  running: ReadonlySet<string>,
  servers: () => Promise<Result<string>>,
): Promise<ProjectFindings> {
  const link = project.tracker;
  const listed = link ? await servers() : undefined;
  const base = {
    key: project.key,
    path: project.path,
    ...(project.github ? { github: project.github.repo } : {}),
    ...(link
      ? {
          tracker: {
            service: link.service,
            scope: link.scope,
            server: listed?.ok ? trackerServerState(listed.value, link.service) : 'unknown',
            folder: ctx.trackerFolder,
          } as const,
        }
      : {}),
  };
  const { environment } = project;
  if (environment.kind === 'wsl' && !running.has(environment.distro.toLowerCase())) {
    return { ...base, state: 'unreachable' };
  }
  if (!(await folderExists(ctx, environment, project.path))) return { ...base, state: 'no-folder' };
  const root = await ctx.git(environment).root(project.path);
  return { ...base, state: root === undefined ? 'not-git' : 'ok' };
}

/** The user's own definitions named after a role, with the tools each lists. */
async function roleFindings(ctx: Context): Promise<RoleFindings[]> {
  const folder = await ctx.definitions.userFolder(HOST);
  if (folder === undefined) return [];
  const names = new Set(Object.values(ROLE_AGENTS));
  return (await ctx.definitions.list(folder)).flatMap(({ file, text }) => {
    const parsed = parseAgentFile(text);
    if (!parsed.ok || !names.has(parsed.value.definition.name)) return [];
    const { name, tools } = parsed.value.definition;
    return [{ name, file, tools: tools ?? [] }];
  });
}

/** One short non-interactive session with the hooks, in a throw-away folder. */
async function verify(ctx: Context, inspection: Inspection): Promise<string | undefined> {
  const { side, environment, agent, node } = inspection;
  const cannot = (why: string) => `Cannot verify the hooks on ${side}: ${why}`;
  if (!agent) return cannot('the agent CLI was not found.');
  if (agent.version === undefined) return cannot('the version of the agent CLI could not be read.');
  let tools: Awaited<ReturnType<typeof wslTools>> | undefined;
  if (environment.kind === 'wsl') {
    try {
      tools = wslTools(environment.distro, inspection.found);
    } catch (error) {
      return cannot((error as Error).message);
    }
  } else if (node && !node.recent) {
    return cannot(
      `Node.js ${String(MIN_HOOK_NODE)} or later is needed (this one is ${node.version ?? '?'}).`,
    );
  }
  const scratch = await ctx.tools.scratchFolder(environment);
  if (!scratch) return cannot('no throw-away folder could be made.');
  ctx.io.out(
    `Verifying the hooks on ${side} with agent CLI ${agent.version}: one short non-interactive session (one model call).`,
  );
  const sessionId = ctx.newId();
  const instanceId = ctx.newId();
  try {
    const result = await ctx.launch(
      {
        mode: 'start',
        sessionId,
        cheapestModel: true,
        nonInteractive: true,
        prompt: VERIFY_PROMPT,
      },
      { cwd: scratch.path, environment, instanceId, ...(tools ? { wsl: tools } : {}) },
    );
    if (!result.ok) return result.error;
  } finally {
    await scratch.remove();
  }
  const check = checkVerification(await ctx.hooks.events(sessionId), instanceId);
  if (!check.ok) {
    return [
      `The hooks could not be verified on ${side} with agent CLI ${agent.version}:`,
      ...check.problems.map((p) => `  ${p}`),
    ].join('\n');
  }
  const { version } = agent;
  await updateOrFail(ctx.store, verifiedSpec, (all) =>
    recordVerified(all, side, version, ctx.now()),
  );
  ctx.io.out(`Hooks verified on ${side} with agent CLI ${version}.`);
  return undefined;
}

export async function doctorCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      verify: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const distros = new Map<string, string>();
  for (const p of projects) {
    if (p.environment.kind === 'wsl') {
      distros.set(p.environment.distro.toLowerCase(), p.environment.distro);
    }
  }
  const running = new Set((await ctx.runningDistros()).map((d) => d.toLowerCase()));
  // Listed once, and only when a project reads Linear or Asana.
  let listing: Promise<Result<string>> | undefined;
  const servers = () => (listing ??= ctx.trackerServers());
  const inspections: Inspection[] = [await inspect(ctx, HOST)];
  const stopped: string[] = [];
  for (const [lower, distro] of distros) {
    if (running.has(lower)) inspections.push(await inspect(ctx, wsl(distro)));
    else stopped.push(distro);
  }
  const records = await loadOrFail(ctx.store, verifiedSpec);
  const findings: SetupFindings = {
    sides: inspections.map((i) => sideFindings(i, records)),
    stopped,
    gh: await ghFindings(ctx),
    projects: await Promise.all(projects.map((p) => projectFindings(ctx, p, running, servers))),
    roles: await roleFindings(ctx),
  };
  const checks = setupChecks(findings);
  if (values.json) ctx.io.out(JSON.stringify({ checks }));
  else for (const line of render(checks)) ctx.io.out(line);
  if (!values.verify) return;
  const failures: string[] = [];
  for (const inspection of inspections) {
    const failure = await verify(ctx, inspection);
    if (failure !== undefined) failures.push(failure);
  }
  if (failures.length > 0) throw new CommandError(failures.join('\n'));
}
