// What the window shows of services: their definitions, never a secret's
// value, and where each one stands, with the reason it fails as a message the
// window translates.

import { formatEnvironment, HOST, type LaunchSet, type Project, type Service } from '@dranops/core';

/** What a service needs of its project. */
export type ServiceProject = Pick<Project, 'id' | 'key' | 'environment' | 'path'>;

import type { ProjectView, ServiceRunView, ServiceView } from '../shared/contract.js';
import type { ServiceRun } from './services.js';

export function serviceViews(
  services: readonly Service[],
  projects: readonly ServiceProject[],
): ServiceView[] {
  return services.map((s) => {
    const project =
      s.projectId !== undefined ? projects.find((p) => p.id === s.projectId) : undefined;
    return {
      id: s.id,
      name: s.name,
      command: s.command,
      ...(s.cwd !== undefined ? { cwd: s.cwd } : {}),
      start: s.start,
      health: s.health,
      ...(s.port !== undefined ? { port: s.port } : {}),
      ...(s.waitFor !== undefined ? { waitFor: s.waitFor } : {}),
      ...(project !== undefined ? { projectKey: project.key } : {}),
      side: formatEnvironment(project?.environment ?? HOST),
      variables: s.variables.map((v) =>
        v.secret === true ? { name: v.name, secret: true as const } : { ...v },
      ),
      ...(s.projectId !== undefined && project === undefined
        ? { projectMissing: true as const }
        : {}),
    };
  });
}

export function runViews(runs: readonly ServiceRun[]): ServiceRunView[] {
  return runs.map((run) => {
    const since = run.endedAt ?? run.startedAt ?? run.waitingSince;
    return {
      id: run.id,
      state: run.state,
      ...(run.terminalId !== undefined ? { terminalId: run.terminalId } : {}),
      ...(since !== undefined ? { since } : {}),
      health: run.health.state,
      ...(run.health.state === 'failing'
        ? { reason: { key: `health.${run.health.reason.code}`, params: run.health.reason.params } }
        : {}),
    };
  });
}

/** Each project with its launch terminals, when it has some. */
export function withLaunchSets(
  projects: readonly ProjectView[],
  sets: readonly LaunchSet[],
): ProjectView[] {
  return projects.map((p) => {
    const set = sets.find((s) => s.projectId === p.id);
    return set !== undefined && set.terminals.length > 0 ? { ...p, terminals: set.terminals } : p;
  });
}
