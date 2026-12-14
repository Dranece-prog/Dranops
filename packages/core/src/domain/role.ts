/**
 * The place of an agent in the hierarchy. The orchestrator manages Dranops as a
 * whole; a master coordinates the instances of one feature; a project manager
 * runs the work on a ticket and delegates it; a specialist does one kind of work.
 */
export const ROLES = ['orchestrator', 'master', 'project-manager', 'specialist'] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** The roles that read, summarise and propose: an instance records them. */
export const COORDINATOR_ROLES = ['orchestrator', 'master'] as const;
export type CoordinatorRole = (typeof COORDINATOR_ROLES)[number];

/** Whether a role never changes a file itself: its session gets no tool that does. */
export function readsOnlyRole(role: Role): role is CoordinatorRole {
  return (COORDINATOR_ROLES as readonly string[]).includes(role);
}

/** The agent each role runs as, by name; a specialist runs as the agent it is given. */
export const ROLE_AGENTS: Readonly<Record<Exclude<Role, 'specialist'>, string>> = {
  orchestrator: 'orchestrator',
  master: 'master',
  'project-manager': 'project-manager',
};
