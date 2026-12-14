import { describe, expect, it } from 'vitest';

import { HOST } from '../domain/environment.js';
import type { Project } from '../domain/project.js';
import type { KnownAgent } from '../domain/agent.js';
import { missingAgents, SKILL_AGENTS } from './agents.js';

const project = (id: string, key: string, name: string): Project => ({
  id,
  key,
  name,
  path: `/work/${name}`,
  environment: HOST,
  createdAt: '2026-01-01T00:00:00Z',
});

const agent = (name: string, place: KnownAgent['place']): KnownAgent => ({
  place,
  file: `/x/${name}.md`,
  definition: { name, description: name, prompt: '' },
});

describe('missingAgents', () => {
  const projects = [project('p1', 'WEB', 'web-shop'), project('p2', 'API', 'api')];

  it('proposes an agent for each project without one, and each missing skill agent', () => {
    const proposals = missingAgents(
      projects,
      [agent('web', { kind: 'project', projectId: 'p1' })],
      'en',
    );
    expect(proposals.map((p) => [p.place, p.definition.name, p.reason])).toEqual([
      [{ kind: 'project', projectId: 'p2' }, 'api-developer', 'project'],
      ...SKILL_AGENTS.map((name) => [{ kind: 'user', environment: HOST }, name, 'skill']),
    ]);
  });

  it('writes what the proposed agents do, in the chosen language', () => {
    const [api] = missingAgents([projects[1] as Project], [], 'en');
    expect(api?.definition.description).toBe(
      'Develops in the project api (/work/api): reads its code, changes it and runs its tests.',
    );
    expect(api?.definition.prompt).toContain('You develop in the project api.');
    const [fr] = missingAgents([projects[1] as Project], [], 'fr');
    expect(fr?.definition.prompt).toContain('Tu développes dans le projet api.');
  });

  it('proposes nothing that exists, wherever the name is', () => {
    const known = [
      agent('ops', { kind: 'project', projectId: 'p1' }),
      agent('ops2', { kind: 'project', projectId: 'p2' }),
      ...SKILL_AGENTS.map((name) => agent(name, { kind: 'user', environment: HOST })),
    ];
    expect(missingAgents(projects, known, 'en')).toEqual([]);
  });

  it('gives a free name when the proposed one is taken in the project', () => {
    const known = [agent('api-developer', { kind: 'user', environment: HOST })];
    const [api] = missingAgents([projects[1] as Project], known, 'en');
    expect(api?.definition.name).toBe('api-developer-2');
  });

  it('turns a project key into a name the agent CLI accepts', () => {
    const [p] = missingAgents([project('p3', 'SHOP_2', 'shop')], [], 'en');
    expect(p?.definition.name).toBe('shop-2-developer');
  });
});
