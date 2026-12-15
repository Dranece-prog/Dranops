// Services: named command lines the app runs in a terminal, at its startup or
// on a click, such as a tunnel to a server or a development server. Their
// secret variables are kept in the platform's credential store, never here.

import { fail, ok, type Result } from '../result.js';

export const SERVICE_START_MODES = ['startup', 'manual'] as const;
export type ServiceStartMode = (typeof SERVICE_START_MODES)[number];

export const HEALTH_KINDS = ['process', 'port', 'output', 'command'] as const;

/**
 * How a service shows it is healthy: its process is alive, its port listens,
 * its output showed a pattern, or a command exits with 0.
 */
export type HealthCheck =
  | { readonly kind: 'process' }
  /** The service's own port. */
  | { readonly kind: 'port' }
  | { readonly kind: 'output'; readonly pattern: string }
  | { readonly kind: 'command'; readonly command: string };

/** What a service, or a launch, waits for before it starts: a port, or a pattern in a service's output. */
export type WaitCondition =
  | { readonly kind: 'port'; readonly port: number }
  | { readonly kind: 'output'; readonly service: string; readonly pattern: string };

/** A variable of the service's environment; a secret one keeps no value here. */
export interface ServiceVariable {
  readonly name: string;
  readonly value?: string;
  readonly secret?: true;
}

export interface Service {
  readonly id: string;
  readonly name: string;
  /** Run by the shell of its side: PowerShell on Windows, bash in a distribution. */
  readonly command: string;
  /** Absent: the project's folder, or the user's home for a global service. */
  readonly cwd?: string;
  readonly variables: readonly ServiceVariable[];
  readonly start: ServiceStartMode;
  readonly health: HealthCheck;
  readonly port?: number;
  /** What it waits for before it starts; it starts anyway after a minute. */
  readonly waitFor?: WaitCondition;
  /** Absent: a global service, run on Windows. A project's runs on its side. */
  readonly projectId?: string;
  readonly createdAt: string;
}

/** A definition as the editor sends it: a secret variable may carry its new value. */
export type ServiceDraft = Omit<Service, 'variables'> & {
  readonly variables: readonly (ServiceVariable & { readonly value?: string })[];
};

export type ServiceField =
  'name' | 'command' | 'port' | 'health' | 'wait' | 'variables' | 'project';

export type ServiceProblemCode =
  | 'name-missing'
  | 'name-taken'
  | 'command-missing'
  | 'port-invalid'
  | 'health-needs-port'
  | 'health-pattern-missing'
  | 'health-pattern-invalid'
  | 'health-command-missing'
  | 'wait-port-invalid'
  | 'wait-service-unknown'
  | 'wait-pattern-invalid'
  | 'variable-name-invalid'
  | 'variable-repeated'
  | 'project-unknown';

/** What is wrong with a definition, by field, for the editor to say in the user's language. */
export interface ServiceProblem {
  readonly field: ServiceField;
  readonly code: ServiceProblemCode;
  readonly params?: Readonly<Record<string, string>>;
}

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Every problem of a definition, in the order of the editor's fields; none when it is valid. */
export function checkService(
  service: Service | ServiceDraft,
  context: { readonly others: readonly Service[]; readonly projectIds: readonly string[] },
): ServiceProblem[] {
  const problems: ServiceProblem[] = [];
  const problem = (
    field: ServiceField,
    code: ServiceProblemCode,
    params?: Record<string, string>,
  ) => {
    problems.push({ field, code, ...(params !== undefined ? { params } : {}) });
  };

  const name = service.name.trim();
  if (name === '') problem('name', 'name-missing');
  else if (
    context.others.some(
      (o) => o.id !== service.id && o.name.trim().toLowerCase() === name.toLowerCase(),
    )
  ) {
    problem('name', 'name-taken', { name });
  }
  if (service.command.trim() === '') problem('command', 'command-missing');
  if (service.port !== undefined && !validPort(service.port)) problem('port', 'port-invalid');

  const { health } = service;
  if (health.kind === 'port' && service.port === undefined) problem('health', 'health-needs-port');
  if (health.kind === 'output') {
    if (health.pattern.trim() === '') problem('health', 'health-pattern-missing');
    else if (!validPattern(health.pattern)) {
      problem('health', 'health-pattern-invalid', { pattern: health.pattern });
    }
  }
  if (health.kind === 'command' && health.command.trim() === '') {
    problem('health', 'health-command-missing');
  }

  const wait = service.waitFor;
  if (wait?.kind === 'port' && !validPort(wait.port)) problem('wait', 'wait-port-invalid');
  if (wait?.kind === 'output') {
    if (wait.service === service.id || !context.others.some((o) => o.id === wait.service)) {
      problem('wait', 'wait-service-unknown');
    } else if (wait.pattern.trim() === '' || !validPattern(wait.pattern)) {
      problem('wait', 'wait-pattern-invalid', { pattern: wait.pattern });
    }
  }

  const seen = new Set<string>();
  for (const variable of service.variables) {
    if (!VARIABLE_NAME.test(variable.name)) {
      problem('variables', 'variable-name-invalid', { name: variable.name });
    } else if (seen.has(variable.name)) {
      problem('variables', 'variable-repeated', { name: variable.name });
    }
    seen.add(variable.name);
  }

  if (service.projectId !== undefined && !context.projectIds.includes(service.projectId)) {
    problem('project', 'project-unknown');
  }
  return problems;
}

/** A TCP port a service may listen on. */
export function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** Whether a pattern is one JavaScript can read. */
export function validPattern(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** The platform's credential store, where secret values are kept by key. */
export interface SecretStore {
  /** The values found; a key with none is left out. */
  read(keys: readonly string[]): Promise<Map<string, string>>;
  write(entries: readonly { readonly key: string; readonly value: string }[]): Promise<void>;
  remove(keys: readonly string[]): Promise<void>;
}

/** Where a secret variable's value is kept in the credential store. */
export function secretKey(serviceId: string, name: string): string {
  return `dranops/service/${serviceId}/${name}`;
}

/**
 * The definition to store, without any secret value, and the secret values to
 * write. A secret variable sent without a value keeps the one stored.
 */
export function splitSecrets(draft: ServiceDraft): {
  readonly service: Service;
  readonly secrets: readonly { readonly key: string; readonly value: string }[];
} {
  const secrets: { key: string; value: string }[] = [];
  const variables = draft.variables.map((v): ServiceVariable => {
    if (v.secret !== true)
      return v.value !== undefined ? { name: v.name, value: v.value } : { name: v.name };
    if (v.value !== undefined && v.value !== '') {
      secrets.push({ key: secretKey(draft.id, v.name), value: v.value });
    }
    return { name: v.name, secret: true };
  });
  return { service: { ...draft, variables }, secrets };
}

/**
 * The variables the service's process gets, secrets read from the store by
 * key. Fails with the name of the first secret that is not there.
 */
export function serviceEnvironment(
  service: Service,
  secrets: ReadonlyMap<string, string>,
): Result<Record<string, string>> {
  const env: Record<string, string> = {};
  for (const variable of service.variables) {
    if (variable.secret === true) {
      const value = secrets.get(secretKey(service.id, variable.name));
      if (value === undefined) return fail(variable.name);
      env[variable.name] = value;
    } else {
      env[variable.name] = variable.value ?? '';
    }
  }
  return ok(env);
}
