import type { LaunchRequest } from '@dranops/core';

/** The effort levels the agent CLI accepts, least first. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export function isEffortLevel(value: string): value is (typeof EFFORT_LEVELS)[number] {
  return (EFFORT_LEVELS as readonly string[]).includes(value);
}

/** The cheapest model of the agent CLI, for sessions whose answer does not matter. */
const CHEAPEST_MODEL = 'haiku';

/**
 * Arguments for the agent CLI, passed to it as a list (no shell, so no quoting).
 * `--add-dir` takes several values, so it comes after every other option, and
 * `--` ends the options before the prompt.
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
  if (request.effort !== undefined) args.push('--effort', request.effort);
  if (request.extraDirs !== undefined && request.extraDirs.length > 0) {
    args.push('--add-dir', ...request.extraDirs);
  }
  if (request.prompt !== undefined) args.push('--', request.prompt);
  return args;
}
