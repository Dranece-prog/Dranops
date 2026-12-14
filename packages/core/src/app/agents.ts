// The agents worth creating: one per project that has none, and the skill
// agents every project can use. Nothing is created until the user says so.

import type { AgentDefinition, DefinitionPlace, KnownAgent } from '../domain/agent.js';
import { HOST } from '../domain/environment.js';
import type { Project } from '../domain/project.js';
import type { Language } from '../domain/settings.js';
import { agentTexts, type SkillAgent } from './prompts.js';

/** The transverse agents Dranops proposes, for the user's own agents. */
export const SKILL_AGENTS: readonly SkillAgent[] = [
  'project-manager',
  'security-reviewer',
  'tester',
  'documenter',
];

/** The agent a session on a ticket runs as by default, when the user has it. */
export const PROJECT_MANAGER = 'project-manager';

export interface AgentProposal {
  readonly place: DefinitionPlace;
  readonly definition: AgentDefinition;
  /** `project`: a project without an agent; `skill`: a skill agent missing. */
  readonly reason: 'project' | 'skill';
}

/** A name the agent CLI takes, from a project key: `SHOP_2` → `shop-2`. */
function slug(key: string): string {
  const name = key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return /^[a-z]/.test(name) ? name : `p-${name}`;
}

function free(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name}-${String(n)}`)) n += 1;
  return `${name}-${String(n)}`;
}

export function missingAgents(
  projects: readonly Project[],
  known: readonly KnownAgent[],
  language: Language,
): AgentProposal[] {
  const texts = agentTexts(language);
  const taken = new Set(known.map((a) => a.definition.name));
  const proposals: AgentProposal[] = [];
  for (const project of projects) {
    const has = known.some((a) => a.place.kind === 'project' && a.place.projectId === project.id);
    if (has) continue;
    const name = free(`${slug(project.key)}-developer`, taken);
    taken.add(name);
    proposals.push({
      place: { kind: 'project', projectId: project.id },
      reason: 'project',
      definition: {
        name,
        description: texts.projectDescription(project.name, project.path),
        prompt: texts.projectPrompt(project.name),
      },
    });
  }
  for (const skill of SKILL_AGENTS) {
    if (known.some((a) => a.definition.name === skill)) continue;
    proposals.push({
      place: { kind: 'user', environment: HOST },
      reason: 'skill',
      definition: { name: skill, ...texts.skills[skill] },
    });
  }
  return proposals;
}
