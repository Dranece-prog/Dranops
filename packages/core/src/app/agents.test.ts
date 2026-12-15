import { describe, expect, it } from 'vitest';

import { HOST } from '../domain/environment.js';
import type { Project } from '../domain/project.js';
import type { KnownAgent } from '../domain/agent.js';
import { missingAgents, roleDefinition, SKILL_AGENTS } from './agents.js';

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

const USER = { kind: 'user', environment: HOST } as const;

describe('missingAgents', () => {
  const api = project('p2', 'API', 'api');
  const projects = [project('p1', 'WEB', 'web-shop'), api];

  it('proposes an agent for each project without one, each missing skill agent and each role', () => {
    const proposals = missingAgents(
      projects,
      [agent('web', { kind: 'project', projectId: 'p1' })],
      'en',
    );
    expect(proposals.map((p) => [p.place, p.definition.name, p.reason])).toEqual([
      [{ kind: 'project', projectId: 'p2' }, 'api-developer', 'project'],
      ...SKILL_AGENTS.map((name) => [USER, name, 'skill']),
      [USER, 'orchestrator', 'role'],
      [USER, 'master', 'role'],
      [USER, 'support', 'role'],
    ]);
  });

  it('writes what the proposed agents do, in the chosen language', () => {
    const [en] = missingAgents([api], [], 'en');
    expect(en?.definition.description).toBe(
      'Develops in the project api (/work/api): reads its code, changes it and runs its tests.',
    );
    expect(en?.definition.prompt).toContain('You develop in the project api.');
    const [fr] = missingAgents([api], [], 'fr');
    expect(fr?.definition.prompt).toContain('Tu développes dans le projet api.');
  });

  it('proposes a project manager that delegates, and reports through Dranops', () => {
    expect(SKILL_AGENTS[0]).toBe('project-manager');
    const manager = (language: 'en' | 'fr') =>
      missingAgents([], [], language).find((p) => p.definition.name === 'project-manager')
        ?.definition;
    expect(manager('en')?.prompt).toContain('with the Agent tool');
    expect(manager('en')?.prompt).toContain('add_note');
    expect(manager('fr')?.prompt).toContain('avec l’outil Agent');
    // The agent CLI chooses on the description: English in both languages.
    expect(manager('fr')?.description).toBe(manager('en')?.description);
  });

  it('proposes the roles on the model given for each, leaving their tools to the launch', () => {
    const roles = missingAgents([], [], 'en', {
      orchestrator: 'sonnet',
      master: 'haiku',
      support: 'opus',
    }).filter((p) => p.reason === 'role');
    expect(roles.map((p) => [p.definition.name, p.definition.model])).toEqual([
      ['orchestrator', 'sonnet'],
      ['master', 'haiku'],
      ['support', 'opus'],
    ]);
    // A definition that lists tools narrows the session's: Dranops' own would go.
    expect(roles.every((p) => p.definition.tools === undefined)).toBe(true);
  });

  it('proposes a support agent that only proposes commands, and never runs one', () => {
    const support = (language: 'en' | 'fr') =>
      missingAgents([], [], language).find((p) => p.definition.name === 'support')?.definition;
    expect(support('en')?.prompt).toContain('propose_remote_command');
    expect(support('en')?.prompt).toContain('read_result');
    expect(support('fr')?.prompt).toContain('read_result');
    expect(support('en')?.prompt).toContain('You never run a command yourself.');
    expect(support('fr')?.prompt).toContain('Tu ne lances jamais de commande toi-même.');
    expect(support('fr')?.description).toBe(support('en')?.description);
  });

  it('proposes nothing that exists, wherever the name is', () => {
    const known = [
      agent('ops', { kind: 'project', projectId: 'p1' }),
      agent('ops2', { kind: 'project', projectId: 'p2' }),
      ...[...SKILL_AGENTS, 'orchestrator', 'master', 'support'].map((name) => agent(name, USER)),
    ];
    expect(missingAgents(projects, known, 'en')).toEqual([]);
  });

  it('gives a free name when the proposed one is taken in the project', () => {
    const known = [agent('api-developer', USER)];
    const [free] = missingAgents([api], known, 'en');
    expect(free?.definition.name).toBe('api-developer-2');
  });

  it('turns a project key into a name the agent CLI accepts', () => {
    const [p] = missingAgents([project('p3', 'SHOP_2', 'shop')], [], 'en');
    expect(p?.definition.name).toBe('shop-2-developer');
  });
});

describe('roleDefinition', () => {
  it('is the proposed definition, for a session of the role when the user has none', () => {
    const proposed = missingAgents([], [], 'fr', { master: 'sonnet' }).find(
      (p) => p.definition.name === 'master',
    );
    expect(roleDefinition('master', 'fr', 'sonnet')).toEqual(proposed?.definition);
  });

  it('tells the orchestrator it never implements, and how it gets work done', () => {
    const { prompt, description } = roleDefinition('orchestrator', 'en');
    expect(description).toBe(
      'Manages Dranops as a whole: answers about projects, tickets and sessions, and proposes what to start. Never implements.',
    );
    expect(prompt).toContain('You never implement anything');
    for (const tool of ['pending_items', 'list_instances', 'propose_dispatch', 'Agent tool']) {
      expect(prompt).toContain(tool);
    }
    expect(roleDefinition('orchestrator', 'fr').prompt).toContain('Tu n’implémentes jamais rien');
  });

  it('tells a master to follow its children through their reports, not their transcripts', () => {
    const { prompt } = roleDefinition('master', 'en');
    for (const tool of ['list_children', 'child_detail', 'send_child_note', 'propose_dispatch']) {
      expect(prompt).toContain(tool);
    }
    expect(prompt).toContain('do not read their transcripts');
    expect(roleDefinition('master', 'fr').prompt).toContain('ne lis pas leurs transcriptions');
    expect(roleDefinition('master', 'fr').description).toBe(
      roleDefinition('master', 'en').description,
    );
  });

  it("names the orchestrator's service tools, which propose and never start", () => {
    expect(roleDefinition('orchestrator', 'en').prompt).toContain(
      'For a command the user keeps running beside their work, such as a tunnel or a development server, list_services says which services exist and propose_service proposes a new one: the user reviews it in the service editor before it is saved.',
    );
    expect(roleDefinition('orchestrator', 'fr').prompt).toContain(
      'Pour une commande que l’utilisateur garde lancée à côté de son travail, comme un tunnel ou un serveur de développement, list_services dit quels services existent et propose_service en propose un nouveau : l’utilisateur le relit dans l’éditeur de services avant qu’il soit enregistré.',
    );
  });

  it('tells the roles to read again before they say where things stand', () => {
    expect(roleDefinition('master', 'en').prompt).toContain(
      'Your children move without telling you: read list_children again before you say where one stands, rather than answer from what you read earlier.',
    );
    expect(roleDefinition('master', 'fr').prompt).toContain(
      'Tes enfants avancent sans te prévenir : relis list_children avant de dire où en est l’un d’eux, plutôt que de répondre avec ce que tu as lu plus tôt.',
    );
    expect(roleDefinition('orchestrator', 'en').prompt).toContain(
      'Sessions move without telling you: read again before you say where things stand, rather than answer from what you read earlier.',
    );
    expect(roleDefinition('orchestrator', 'fr').prompt).toContain(
      'Les sessions avancent sans te prévenir : relis avant de dire où en sont les choses, plutôt que de répondre avec ce que tu as lu plus tôt.',
    );
  });
});
