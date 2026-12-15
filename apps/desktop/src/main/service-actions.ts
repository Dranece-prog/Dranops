// Saving and removing service definitions. What the editor sends is checked
// field by field; the secret values go to the credential store first, and the
// definition is stored without them only once they are kept.

import {
  checkService,
  HEALTH_KINDS,
  SERVICE_START_MODES,
  secretKey,
  servicesSpec,
  splitSecrets,
  type HealthCheck,
  type SecretStore,
  type Service,
  type ServiceDraft,
  type ServiceProblem,
  type WaitCondition,
} from '@dranops/core';

import type { Message, Outcome, ServiceProblemView } from '../shared/contract.js';

export interface ServiceActionContext {
  readonly services: () => Promise<readonly Service[]>;
  /** Changes the stored definitions in one write. */
  readonly write: (apply: (items: readonly Service[]) => Service[]) => Promise<Outcome>;
  readonly projectIds: () => Promise<readonly string[]>;
  readonly secrets: SecretStore;
  readonly newId: () => string;
  readonly now: () => string;
}

export type SaveServiceOutcome =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly problems: readonly ServiceProblem[] }
  | { readonly ok: false; readonly error: Message };

const invalid = (): SaveServiceOutcome => ({ ok: false, error: { key: 'service.invalid' } });
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The editor's fields as a draft; undefined when they are not one. */
function draftOf(raw: unknown, id: string, createdAt: string): ServiceDraft | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const health = r.health as Record<string, unknown> | undefined;
  const kind = text(health?.kind);
  if (kind === undefined || !(HEALTH_KINDS as readonly string[]).includes(kind)) return undefined;
  const check: HealthCheck =
    kind === 'output'
      ? { kind, pattern: text(health?.pattern) ?? '' }
      : kind === 'command'
        ? { kind, command: text(health?.command) ?? '' }
        : { kind: kind as 'process' | 'port' };
  const start = text(r.start) ?? 'manual';
  if (!(SERVICE_START_MODES as readonly string[]).includes(start)) return undefined;
  if (r.port !== undefined && typeof r.port !== 'number') return undefined;
  if (!Array.isArray(r.variables ?? [])) return undefined;
  const variables: ServiceDraft['variables'][number][] = [];
  for (const v of (r.variables ?? []) as unknown[]) {
    const variable = v as Record<string, unknown> | null;
    const name = text(variable?.name);
    if (name === undefined) return undefined;
    const value = text(variable?.value);
    variables.push({
      name: name.trim(),
      ...(value !== undefined ? { value } : {}),
      ...(variable?.secret === true ? { secret: true as const } : {}),
    });
  }
  const wait = (r.waitFor ?? undefined) as Record<string, unknown> | undefined;
  let waitFor: WaitCondition | undefined;
  if (wait?.kind === 'port' && typeof wait.port === 'number') {
    waitFor = { kind: 'port', port: wait.port };
  } else if (wait?.kind === 'output') {
    waitFor = {
      kind: 'output',
      service: text(wait.service) ?? '',
      pattern: text(wait.pattern) ?? '',
    };
  } else if (wait !== undefined) {
    return undefined;
  }
  const cwd = text(r.cwd)?.trim();
  const projectId = text(r.projectId);
  return {
    id,
    name: text(r.name)?.trim() ?? '',
    command: text(r.command)?.trim() ?? '',
    variables,
    start: start as ServiceDraft['start'],
    health: check,
    ...(cwd !== undefined && cwd !== '' ? { cwd } : {}),
    ...(typeof r.port === 'number' ? { port: r.port } : {}),
    ...(waitFor !== undefined ? { waitFor } : {}),
    ...(projectId !== undefined && projectId !== '' ? { projectId } : {}),
    createdAt,
  };
}

/** Adds a service, or replaces the one with the id given. */
export async function saveService(
  ctx: ServiceActionContext,
  raw: unknown,
): Promise<SaveServiceOutcome> {
  const all = await ctx.services();
  const givenId = text((raw as Record<string, unknown> | null)?.id);
  const edited = givenId !== undefined ? all.find((s) => s.id === givenId) : undefined;
  if (givenId !== undefined && edited === undefined) {
    return { ok: false, error: { key: 'service.unknown' } };
  }
  const draft = draftOf(raw, edited?.id ?? ctx.newId(), edited?.createdAt ?? ctx.now());
  if (draft === undefined) return invalid();
  const problems = checkService(draft, { others: all, projectIds: await ctx.projectIds() });
  if (problems.length > 0) return { ok: false, problems };
  const { service, secrets } = splitSecrets(draft);
  if (!servicesSpec.validate(service).ok) return invalid();
  try {
    await ctx.secrets.write(secrets);
  } catch (error) {
    return {
      ok: false,
      error: { key: 'service.secrets-unavailable', params: { reason: reason(error) } },
    };
  }
  const saved = await ctx.write((items) =>
    edited !== undefined
      ? items.map((s) => (s.id === service.id ? service : s))
      : [...items, service],
  );
  if (!saved.ok) return saved;
  // A secret no longer used is removed; one left behind would harm nothing.
  const still = new Set(service.variables.filter((v) => v.secret === true).map((v) => v.name));
  const unused = (edited?.variables ?? [])
    .filter((v) => v.secret === true && !still.has(v.name))
    .map((v) => secretKey(service.id, v.name));
  await ctx.secrets.remove(unused).catch(() => undefined);
  return { ok: true, id: service.id };
}

/** Removes a service's definition, then its secrets. */
export async function removeService(ctx: ServiceActionContext, id: string): Promise<Outcome> {
  const service = (await ctx.services()).find((s) => s.id === id);
  if (!service) return { ok: false, error: { key: 'service.unknown' } };
  const removed = await ctx.write((items) => items.filter((s) => s.id !== id));
  if (!removed.ok) return removed;
  await ctx.secrets
    .remove(service.variables.filter((v) => v.secret === true).map((v) => secretKey(id, v.name)))
    .catch(() => undefined);
  return { ok: true };
}

/** The editor's draft with its project found by key; a key not found is kept, for the check to name. */
export function draftFromView<T extends object>(
  view: T & { readonly projectKey?: string },
  projects: readonly { readonly id: string; readonly key: string }[],
): Omit<T, 'projectKey'> & { projectId?: string } {
  const { projectKey, ...rest } = view;
  if (projectKey === undefined || projectKey === '') return rest;
  const found = projects.find((p) => p.key.toLowerCase() === projectKey.toLowerCase());
  return { ...rest, projectId: found?.id ?? projectKey };
}

/** Each problem as a message of the window, by field. */
export function problemViews(problems: readonly ServiceProblem[]): ServiceProblemView[] {
  return problems.map((p) => ({
    field: p.field,
    message: {
      key: `service-problem.${p.code}`,
      ...(p.params !== undefined ? { params: p.params } : {}),
    },
  }));
}
