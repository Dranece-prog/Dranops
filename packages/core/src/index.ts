/**
 * @dranops/core — pure logic, no I/O. Inputs (file contents, listings, time) are
 * passed in; decisions come out.
 */

export const PROJECT_NAME = 'dranops';

export interface StatusInfo {
  readonly name: string;
  readonly version: string;
  readonly stage: 'early' | 'beta' | 'stable';
}

/** Render a one-line, human-readable status string. */
export function formatStatus(info: StatusInfo): string {
  return `${info.name} ${info.version} (${info.stage})`;
}

export * from './result.js';
export * from './domain/environment.js';
export * from './domain/project.js';
export * from './domain/ticket.js';
export * from './domain/scope.js';
export * from './domain/pull-request.js';
export * from './domain/agent.js';
export * from './domain/role.js';
export * from './domain/card.js';
export * from './domain/note.js';
export * from './domain/journal.js';
export * from './domain/workflow.js';
export * from './domain/service.js';
export * from './domain/launch-set.js';
export * from './domain/support.js';
export * from './app/health.js';
export * from './app/secret-filter.js';
export * from './app/command-class.js';
export * from './app/capture.js';
export * from './app/workflow.js';
export * from './app/rollup.js';
export * from './app/workflow-recommend.js';
export * from './app/costs.js';
export * from './app/journal.js';
export * from './app/run-log.js';
export * from './app/review-suggestions.js';
export * from './app/cards.js';
export * from './app/agents.js';
export * from './store/collection.js';
export * from './store/collections.js';
export * from './app/projects.js';
export * from './app/tickets.js';
export * from './app/ticket-source.js';
export * from './app/ticket-filter.js';
export * from './app/github.js';
export * from './app/trackers.js';
export * from './app/links.js';
export * from './agent/session.js';
export * from './agent/adapter.js';
export * from './agent/status.js';
export * from './app/sessions.js';
export * from './domain/wsl-path.js';
export * from './domain/instance.js';
export * from './agent/launch.js';
export * from './app/instances.js';
export * from './app/adopt.js';
export * from './app/layout-tree.js';
export * from './app/layouts.js';
export * from './app/windows.js';
export * from './agent/events.js';
export * from './domain/appearance.js';
export * from './domain/settings.js';
export * from './app/prompts.js';
export * from './app/alerts.js';
export * from './app/preflight.js';
export * from './app/worktrees.js';
export * from './app/doctor.js';
export * from './app/setup-check.js';
export * from './agent/status-file.js';
export * from './agent/quota-probe.js';
export * from './agent/terminal-mark.js';
export * from './tools/catalog.js';
