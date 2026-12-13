/**
 * What a job started on a ticket is asked to do. Until the workflow of a later
 * version, the scope only shapes the first message and whether the job may
 * create a branch.
 */
export const JOB_SCOPES = ['full', 'analyse', 'implement', 'test', 'review'] as const;

export type JobScope = (typeof JOB_SCOPES)[number];

export function isJobScope(value: string): value is JobScope {
  return (JOB_SCOPES as readonly string[]).includes(value);
}

/**
 * A job that only reads a ticket's branch: it never creates one, and can share
 * a branch another folder holds through a worktree on no branch.
 */
export function readsOnly(scope: JobScope): boolean {
  return scope === 'analyse' || scope === 'test' || scope === 'review';
}
