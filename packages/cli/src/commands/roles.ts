// The sessions that coordinate: the orchestrator, one per data folder, which
// manages Dranops as a whole, and the masters of features. They read and
// propose; their launch gives them no tool that changes a file.

import { parseArgs } from 'node:util';

import { EFFORT_LEVELS, isEffortLevel } from '@dranops/agent-claude';
import { HOST, instancesSpec, ROLE_AGENTS, type Instance, type LaunchRequest } from '@dranops/core';

import { CommandError, loadOrFail, type Context } from '../context.js';
import { roleAgents } from './agents.js';
import { checkGivenId, resumeInstance, short, startInstance } from './instances.js';

export const ROLE_USAGE = ['dranops orchestrator [--model <m>] [--effort <level>] [--id <uuid>]'];

/** The orchestrator's folder, in the data directory: neutral, on Windows. */
const ORCHESTRATOR_FOLDER = 'orchestrator';

function checkEffort(effort: string | undefined): void {
  if (effort !== undefined && !isEffortLevel(effort)) {
    throw new CommandError(`"${effort}" is not an effort level: ${EFFORT_LEVELS.join(', ')}.`);
  }
}

/**
 * Opens the orchestrator: the one not archived, resumed, or a new one. It
 * reaches projects, WSL ones included, only through Dranops' tools.
 */
export async function orchestratorCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      model: { type: 'string' },
      effort: { type: 'string' },
      id: { type: 'string' },
    },
  });
  checkEffort(values.effort);
  const more: Pick<LaunchRequest, 'model' | 'effort'> = {
    ...(values.model !== undefined ? { model: values.model } : {}),
    ...(values.effort !== undefined ? { effort: values.effort } : {}),
  };
  const current = (await loadOrFail(ctx.store, instancesSpec)).find(
    (i) => i.role === 'orchestrator' && i.state !== 'archived',
  );
  if (current) {
    await resumeInstance(ctx, current, more);
    return;
  }
  if (values.id !== undefined) await checkGivenId(ctx, values.id);
  const cwd = await ctx.freeFolder(ORCHESTRATOR_FOLDER);
  const now = ctx.now();
  const instance: Instance = {
    id: values.id ?? ctx.newId(),
    projectIds: [],
    sessionIds: [ctx.newId()],
    environment: HOST,
    cwd,
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
    role: 'orchestrator',
  };
  const agents = await roleAgents(ctx, 'orchestrator');
  ctx.io.out(
    `Orchestrator ${short(instance.id)} starting in ${cwd}: it reads and proposes, and never changes a file.`,
  );
  await startInstance(ctx, instance, {
    mode: 'start',
    sessionId: instance.sessionIds[0] ?? '',
    role: 'orchestrator',
    agent: ROLE_AGENTS.orchestrator,
    ...more,
    ...(agents !== undefined ? { agents } : {}),
  });
}
