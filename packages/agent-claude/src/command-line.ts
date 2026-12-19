import {
  readsOnlyRole,
  SUPPORT_TOOLS,
  type LaunchRequest,
  type StepPermissions,
} from '@dranops/core';

/** The effort levels the agent CLI accepts, least first. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export function isEffortLevel(value: string): value is (typeof EFFORT_LEVELS)[number] {
  return (EFFORT_LEVELS as readonly string[]).includes(value);
}

/** What a read-only step may use: reading files, and Dranops' tools. */
const READ_TOOLS = ['Read', 'Glob', 'Grep'];
/**
 * A coordinator reads, delegates, and finds Dranops' tools: without the tool
 * search, a first message sent while Dranops' server still connects finds
 * none of them (docs/validation/v9.md).
 */
const ROLE_TOOLS = [...READ_TOOLS, 'Agent', 'ToolSearch'];
/** Dranops' own tools, which every step needs to report. */
const DRANOPS_TOOLS = 'mcp__dranops';
/** A support session gets Dranops' support tools only, by name. */
const SUPPORT_DRANOPS_TOOLS = SUPPORT_TOOLS.map((name) => `${DRANOPS_TOOLS}__${name}`);

/** The cheapest model of the agent CLI, for sessions whose answer does not matter. */
const CHEAPEST_MODEL = 'haiku';

/**
 * Arguments for the agent CLI, passed to it as a list (no shell, so no quoting).
 * `--mcp-config`, `--allowedTools` and `--add-dir` take several values, so they
 * come after every other option, and `--` ends the options before the prompt. The user's own
 * tool servers stay, Dranops' added to them, except for a role that only
 * reads: it gets Dranops' alone.
 */
export function agentArguments(request: LaunchRequest): string[] {
  const args: string[] = [
    ...(request.nonInteractive === true ? ['-p'] : []),
    request.mode === 'start' ? '--session-id' : '--resume',
    request.sessionId,
  ];
  if (request.settingsFile !== undefined) args.push('--settings', request.settingsFile);
  const model = request.model ?? (request.cheapestModel === true ? CHEAPEST_MODEL : undefined);
  if (model !== undefined) args.push('--model', model);
  if (request.agent !== undefined) args.push('--agent', request.agent);
  if (request.agents !== undefined && Object.keys(request.agents).length > 0) {
    args.push('--agents', JSON.stringify(request.agents));
  }
  if (request.effort !== undefined) args.push('--effort', request.effort);
  // A role that only reads is read only, whatever it is given besides.
  const readOnlyRole = request.role !== undefined && readsOnlyRole(request.role);
  const permissions: StepPermissions | undefined = readOnlyRole
    ? { access: 'read' }
    : request.permissions;
  if (permissions !== undefined) {
    // Read-only refuses what is not allowed, without asking: an automatic
    // step never stops on a question. An editing step edits without asking.
    const read = permissions.access === 'read';
    args.push('--permission-mode', read ? 'dontAsk' : 'acceptEdits');
  }
  if (request.mcpConfig !== undefined) args.push('--mcp-config', request.mcpConfig);
  // Dranops' tools alone: the user's other servers would load every tool of
  // theirs in full, since the role has no tool search (docs/validation/v9.md).
  if (readOnlyRole) args.push('--strict-mcp-config');
  // The built-in tools the session has at all: no definition widens them, and
  // its sub-agents get no more (docs/validation/v9.md).
  if (readOnlyRole) args.push('--tools', ROLE_TOOLS.join(','));
  if (permissions !== undefined) {
    args.push(
      '--allowedTools',
      ...(permissions.access === 'read' ? READ_TOOLS : []),
      ...(permissions.allow ?? []),
      ...(request.role === 'support' ? SUPPORT_DRANOPS_TOOLS : [DRANOPS_TOOLS]),
    );
  }
  if (request.extraDirs !== undefined && request.extraDirs.length > 0) {
    args.push('--add-dir', ...request.extraDirs);
  }
  if (request.prompt !== undefined) args.push('--', request.prompt);
  return args;
}

/**
 * A quota probe: one word from the cheapest model, the stream's events
 * printed (one of them gives the quota windows), no tool server started and
 * nothing kept in the user's history (docs/validation/v12.md).
 */
export const PROBE_ARGUMENTS: readonly string[] = [
  '-p',
  '--model',
  CHEAPEST_MODEL,
  '--output-format',
  'stream-json',
  '--verbose',
  '--no-session-persistence',
  '--strict-mcp-config',
  '--',
  'Reply with the single word ok.',
];

/** Turns a ticket read may take: a listing or two, with room for a page more. */
const TRACKER_READ_TURNS = 12;

/**
 * A read of Linear or Asana by the agent CLI with its own connector: the
 * cheapest model, only the given tools, the reply as one JSON result, and
 * nothing kept in the user's history. Run in the folder kept for these reads,
 * where the services' servers are registered (docs/validation/v12.md).
 */
export function trackerReadArguments(tools: readonly string[], prompt: string): string[] {
  return [
    '-p',
    '--model',
    CHEAPEST_MODEL,
    '--output-format',
    'json',
    '--max-turns',
    String(TRACKER_READ_TURNS),
    '--no-session-persistence',
    '--allowedTools',
    tools.join(','),
    '--',
    prompt,
  ];
}
