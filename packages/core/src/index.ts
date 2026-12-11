/**
 * @dranops/core — pure logic, no I/O.
 *
 * Skeleton only: this module exposes project metadata and a single formatting
 * helper so that the CLI and tests have something real to exercise.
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
