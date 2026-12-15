import { describe, expect, it } from 'vitest';

import { COORDINATOR_ROLES, isRole, readsOnlyRole, ROLE_AGENTS, ROLES } from './role.js';

describe('roles', () => {
  it('names the four places of the hierarchy', () => {
    expect(ROLES).toEqual(['orchestrator', 'master', 'project-manager', 'specialist']);
    expect(isRole('master')).toBe(true);
    expect(isRole('boss')).toBe(false);
  });

  it('makes the orchestrator and a master read only, never the roles that do the work', () => {
    expect(ROLES.filter(readsOnlyRole)).toEqual(['orchestrator', 'master']);
    expect(COORDINATOR_ROLES).toEqual(['orchestrator', 'master']);
  });

  it('runs each role but the specialist as an agent of its own name', () => {
    expect(ROLE_AGENTS).toEqual({
      orchestrator: 'orchestrator',
      master: 'master',
      'project-manager': 'project-manager',
    });
  });
});
