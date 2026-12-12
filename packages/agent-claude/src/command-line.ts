import type { LaunchRequest } from '@dranops/core';

/**
 * Arguments for the agent CLI, passed to it as a list (no shell, so no quoting).
 * `--add-dir` takes several values, so it comes after every other option, and
 * `--` ends the options before the prompt.
 */
/** The cheapest model of the agent CLI, for sessions whose answer does not matter. */
const CHEAPEST_MODEL = 'haiku';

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
  if (request.extraDirs !== undefined && request.extraDirs.length > 0) {
    args.push('--add-dir', ...request.extraDirs);
  }
  if (request.prompt !== undefined) args.push('--', request.prompt);
  return args;
}
