import { describe, expect, it } from 'vitest';

import {
  COORDINATOR_ROLES,
  INSTANCE_ROLES,
  isRole,
  readsOnlyRole,
  ROLE_AGENTS,
  ROLES,
} from './role.js';

describe('roles', () => {
  it('names the places of the hierarchy, and support beside them', () => {
    expect(ROLES).toEqual(['orchestrator', 'master', 'project-manager', 'specialist', 'support']);
    expect(isRole('master')).toBe(true);
    expect(isRole('support')).toBe(true);
    expect(isRole('boss')).toBe(false);
  });

  it('makes the orchestrator, a master and a support session read only, never the roles that do the work', () => {
    expect(ROLES.filter(readsOnlyRole)).toEqual(['orchestrator', 'master', 'support']);
    expect(INSTANCE_ROLES).toEqual(['orchestrator', 'master', 'support']);
    expect(COORDINATOR_ROLES).toEqual(['orchestrator', 'master']);
  });

  it('runs each role but the specialist as an agent of its own name', () => {
    expect(ROLE_AGENTS).toEqual({
      orchestrator: 'orchestrator',
      master: 'master',
      'project-manager': 'project-manager',
      support: 'support',
    });
  });
});
