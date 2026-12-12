import type { LaunchRequest } from '@dranops/core';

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
  if (request.model !== undefined) args.push('--model', request.model);
  if (request.agent !== undefined) args.push('--agent', request.agent);
  if (request.extraDirs !== undefined && request.extraDirs.length > 0) {
    args.push('--add-dir', ...request.extraDirs);
  }
  if (request.prompt !== undefined) args.push('--', request.prompt);
  return args;
}
