import { parseArgs } from 'node:util';

import {
  checkVerification,
  formatEnvironment,
  hookVerification,
  HOST,
  projectsSpec,
  recordVerified,
  verifiedSpec,
  wsl,
  type Environment,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  updateOrFail,
  type Context,
  type WslAgentFound,
} from '../context.js';
import { MIN_HOOK_NODE, wslTools } from './instances.js';

export const DOCTOR_USAGE = ['dranops doctor [--verify]'];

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

function report(inspection: Inspection, ctxVerified: Parameters<typeof hookVerification>[2]) {
  const { environment, agent, git, node } = inspection;
  const where = environment.kind === 'host' ? 'on the PATH' : `in ${environment.distro}`;
  const lines: string[] = [inspection.side];
  if (agent) {
    lines.push(row('agent CLI', 'ok', `${agent.version ?? 'version unknown'} (${agent.path})`));
  } else if (environment.kind === 'host') {
    lines.push(
      row('agent CLI', 'missing', 'not found on the PATH (install it, or set DRANOPS_AGENT_PATH)'),
    );
  } else {
    lines.push(
      row(
        'agent CLI',
        'missing',
        `not found in ${environment.distro} (looked on the PATH of an interactive bash and where its installers put it)`,
      ),
    );
  }
  lines.push(
    git !== undefined ? row('git', 'ok', git) : row('git', 'missing', `not found ${where}`),
  );
  if (node === undefined) lines.push(row('Node.js', 'missing', `not found ${where}`));
  else if (node.recent) lines.push(row('Node.js', 'ok', node.text));
  else
    lines.push(
      row('Node.js', 'old', `${node.text}: the hooks need ${String(MIN_HOOK_NODE)} or later`),
    );
  const verification = hookVerification(inspection.side, agent?.version, ctxVerified);
  switch (verification.state) {
    case 'verified':
      lines.push(
        row(
          'hooks',
          'ok',
          `verified with ${verification.version} on ${verification.at.slice(0, 10)}`,
        ),
      );
      break;
    case 'changed':
      lines.push(
        row(
          'hooks',
          'verify',
          `the agent CLI is ${agent?.version ?? '?'}, hooks were verified with ${verification.version}: run \`dranops doctor --verify\``,
        ),
      );
      break;
    case 'never':
      lines.push(
        row('hooks', 'verify', 'never verified with this agent CLI: run `dranops doctor --verify`'),
      );
      break;
    case 'unknown':
      lines.push(row('hooks', '-', 'needs the agent CLI'));
      break;
  }
  return lines;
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
    options: { verify: { type: 'boolean', default: false } },
  });
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const distros = new Map<string, string>();
  for (const p of projects) {
    if (p.environment.kind === 'wsl') {
      distros.set(p.environment.distro.toLowerCase(), p.environment.distro);
    }
  }
  const running = new Set((await ctx.runningDistros()).map((d) => d.toLowerCase()));
  const inspections: Inspection[] = [await inspect(ctx, HOST)];
  const stopped: string[] = [];
  for (const [lower, distro] of distros) {
    if (running.has(lower)) inspections.push(await inspect(ctx, wsl(distro)));
    else stopped.push(distro);
  }
  const records = await loadOrFail(ctx.store, verifiedSpec);
  for (const inspection of inspections) {
    for (const line of report(inspection, records)) ctx.io.out(line);
    if (inspection.environment.kind === 'wsl') continue;
  }
  for (const distro of stopped) {
    ctx.io.out(`wsl:${distro}`);
    ctx.io.out('  not running: not checked (start it, then run doctor again)');
  }
  if (!values.verify) return;
  const failures: string[] = [];
  for (const inspection of inspections) {
    const failure = await verify(ctx, inspection);
    if (failure !== undefined) failures.push(failure);
  }
  if (failures.length > 0) throw new CommandError(failures.join('\n'));
}
