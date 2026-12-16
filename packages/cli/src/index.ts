import { PROJECT_NAME, formatStatus } from '@dranops/core';

import { adoptCommand, ADOPT_USAGE, focusCommand } from './commands/adopt.js';
import { agentCommand, AGENT_USAGE } from './commands/agents.js';
import { configCommand, CONFIG_USAGE } from './commands/config.js';
import { doctorCommand, DOCTOR_USAGE } from './commands/doctor.js';
import {
  forgetCommand,
  INSTANCE_USAGE,
  putAsideCommand,
  resumeCommand,
  startCommand,
} from './commands/instances.js';
import { journalCommand, JOURNAL_USAGE } from './commands/journal.js';
import { fetchCommand, projectCommand, PROJECT_USAGE } from './commands/project.js';
import { masterCommand, orchestratorCommand, ROLE_USAGE } from './commands/roles.js';
import { supportCommand, SUPPORT_USAGE } from './commands/support.js';
import { seenCommand, sessionsCommand, SESSIONS_USAGE, watchCommand } from './commands/sessions.js';
import { ticketCommand, TICKET_USAGE } from './commands/ticket.js';
import { usageCommand, USAGE_USAGE } from './commands/usage.js';
import { gateCommand, stepCommand, workflowCommand, WORKFLOW_USAGE } from './commands/workflow.js';
import { worktreeCommand, WORKTREE_USAGE } from './commands/worktrees.js';
import { CommandError, ForceNeeded, UsageError, type Context } from './context.js';

/** The exit code of a refusal that only --force overcomes. */
export const FORCE_NEEDED = 3;

export type { Context, Git, Io, Store } from './context.js';

export const VERSION = '0.0.0';

const HELP = [
  `Usage: ${PROJECT_NAME} <command> [options]`,
  '',
  ...PROJECT_USAGE.map((l) => `  ${l}`),
  ...TICKET_USAGE.map((l) => `  ${l}`),
  ...SESSIONS_USAGE.map((l) => `  ${l}`),
  ...INSTANCE_USAGE.map((l) => `  ${l}`),
  ...ADOPT_USAGE.map((l) => `  ${l}`),
  ...ROLE_USAGE.map((l) => `  ${l}`),
  ...SUPPORT_USAGE.map((l) => `  ${l}`),
  ...WORKFLOW_USAGE.map((l) => `  ${l}`),
  ...WORKTREE_USAGE.map((l) => `  ${l}`),
  ...AGENT_USAGE.map((l) => `  ${l}`),
  ...CONFIG_USAGE.map((l) => `  ${l}`),
  ...DOCTOR_USAGE.map((l) => `  ${l}`),
  ...USAGE_USAGE.map((l) => `  ${l}`),
  ...JOURNAL_USAGE.map((l) => `  ${l}`),
  '',
  'Options:',
  '  -v, --version  Print the version',
  '  -h, --help     Print this help',
].join('\n');

/** Entry point, free of process globals so it can be tested. Returns the exit code. */
export async function run(argv: readonly string[], ctx: Context): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case undefined:
        ctx.io.out(formatStatus({ name: PROJECT_NAME, version: VERSION, stage: 'early' }));
        return 0;
      case '-v':
      case '--version':
        ctx.io.out(VERSION);
        return 0;
      case '-h':
      case '--help':
        ctx.io.out(HELP);
        return 0;
      case 'project':
        await projectCommand(rest, ctx);
        return 0;
      case 'fetch':
        await fetchCommand(rest, ctx);
        return 0;
      case 'ticket':
        await ticketCommand(rest, ctx);
        return 0;
      case 'sessions':
        await sessionsCommand(rest, ctx);
        return 0;
      case 'watch':
        await watchCommand(rest, ctx);
        return 0;
      case 'seen':
        await seenCommand(rest, ctx);
        return 0;
      case 'start':
        await startCommand(rest, ctx);
        return 0;
      case 'master':
        await masterCommand(rest, ctx);
        return 0;
      case 'orchestrator':
        await orchestratorCommand(rest, ctx);
        return 0;
      case 'support':
        await supportCommand(rest, ctx);
        return 0;
      case 'resume':
        await resumeCommand(rest, ctx);
        return 0;
      case 'adopt':
        await adoptCommand(rest, ctx);
        return 0;
      case 'focus':
        await focusCommand(rest, ctx);
        return 0;
      case 'sleep':
      case 'archive':
        await putAsideCommand(command, rest, ctx);
        return 0;
      case 'step':
        await stepCommand(rest, ctx);
        return 0;
      case 'gate':
        await gateCommand(rest, ctx);
        return 0;
      case 'workflow':
        await workflowCommand(rest, ctx);
        return 0;
      case 'worktree':
        await worktreeCommand(rest, ctx);
        return 0;
      case 'usage':
        await usageCommand(rest, ctx);
        return 0;
      case 'journal':
        await journalCommand(rest, ctx);
        return 0;
      case 'doctor':
        await doctorCommand(rest, ctx);
        return 0;
      case 'agent':
        await agentCommand(rest, ctx);
        return 0;
      case 'config':
        await configCommand(rest, ctx);
        return 0;
      case 'forget':
        await forgetCommand(rest, ctx);
        return 0;
      default:
        throw new UsageError(`Unknown argument: ${command}`);
    }
  } catch (error) {
    if (error instanceof CommandError) {
      ctx.io.err(error.message);
      return error instanceof ForceNeeded ? FORCE_NEEDED : 1;
    }
    // parseArgs reports unknown or malformed options with this code.
    const code = (error as { code?: string }).code;
    if (error instanceof UsageError || code?.startsWith('ERR_PARSE_ARGS') === true) {
      ctx.io.err((error as Error).message);
      ctx.io.err(HELP);
      return 2;
    }
    throw error;
  }
}
