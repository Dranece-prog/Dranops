import type { Environment } from '../domain/environment.js';
import { sameEnvironment } from '../domain/environment.js';
import {
  deriveProjectKey,
  PROJECT_KEY_PATTERN,
  takenTicketKeys,
  uniqueProjectKey,
  type Project,
} from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';

export interface NewProject {
  readonly name: string;
  readonly path: string;
  readonly environment: Environment;
  readonly key?: string;
  readonly baseBranch?: string;
}

export interface PathRules {
  /** True on hosts whose file system ignores letter case (Windows, default macOS). */
  readonly caseInsensitive: boolean;
}

/** Path comparable within one environment: no trailing separator, case folded when relevant. */
export function comparablePath(p: string, env: Environment, rules: PathRules): string {
  const trimmed = p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
  return env.kind === 'host' && rules.caseInsensitive ? trimmed.toLowerCase() : trimmed;
}

export function addProject(
  existing: readonly Project[],
  input: NewProject,
  context: { readonly id: string; readonly now: string; readonly rules: PathRules },
): Result<Project> {
  const name = input.name.trim();
  if (name === '') return fail('A project needs a name.');
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return fail(`A project named "${name}" already exists.`);
  }
  const wanted = comparablePath(input.path, input.environment, context.rules);
  const twin = existing.find(
    (p) =>
      sameEnvironment(p.environment, input.environment) &&
      comparablePath(p.path, p.environment, context.rules) === wanted,
  );
  if (twin) return fail(`This folder is already registered as project "${twin.name}".`);

  const taken = takenTicketKeys(existing);
  let key: string;
  if (input.key !== undefined) {
    key = input.key.toUpperCase();
    if (!PROJECT_KEY_PATTERN.test(key)) return fail('A key is 2 to 10 letters, e.g. APP.');
    if (taken.has(key)) return fail(`The key ${key} is already used.`);
  } else {
    const derived = deriveProjectKey(name);
    if (derived === undefined) return fail(`Cannot derive a key from "${name}"; give one.`);
    key = uniqueProjectKey(derived, taken);
  }

  return ok({
    id: context.id,
    key,
    name,
    environment: input.environment,
    path: input.path,
    ...(input.baseBranch !== undefined ? { baseBranch: input.baseBranch } : {}),
    createdAt: context.now,
  });
}

/** Find a project by key, name or id, ignoring case for key and name. */
export function findProject(projects: readonly Project[], ref: string): Project | undefined {
  const lower = ref.toLowerCase();
  return projects.find(
    (p) => p.id === ref || p.key.toLowerCase() === lower || p.name.toLowerCase() === lower,
  );
}

/** Removing a project with open tickets is refused unless forced; closed tickets keep their history. */
export function removeProject(
  projects: readonly Project[],
  tickets: readonly Ticket[],
  ref: string,
  force: boolean,
): Result<{ readonly removed: Project; readonly remaining: Project[] }> {
  const target = findProject(projects, ref);
  if (!target) return fail(`No project "${ref}".`);
  const open = tickets.filter((t) => t.state === 'open' && t.projectIds.includes(target.id));
  if (open.length > 0 && !force) {
    return fail(
      `Project ${target.key} has ${String(open.length)} open ticket(s) ` +
        `(${open.map((t) => t.ref.id).join(', ')}); close them or force the removal.`,
    );
  }
  return ok({ removed: target, remaining: projects.filter((p) => p !== target) });
}
