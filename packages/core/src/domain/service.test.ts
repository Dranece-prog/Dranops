import { describe, expect, it } from 'vitest';

import { servicesSpec } from '../store/collections.js';
import {
  checkService,
  secretKey,
  serviceEnvironment,
  splitSecrets,
  type Service,
  type ServiceDraft,
} from './service.js';

const NOW = '2026-01-01T10:00:00.000Z';

const service = (extra: Partial<Service> = {}): Service => ({
  id: 'svc-1',
  name: 'Tunnel',
  command: 'ssh -N -L 5433:db:5432 bastion',
  variables: [],
  start: 'startup',
  health: { kind: 'process' },
  createdAt: NOW,
  ...extra,
});

const codes = (draft: Service, others: Service[] = [], projects: string[] = ['p1']) =>
  checkService(draft, { others, projectIds: projects }).map((p) => [p.field, p.code]);

describe('checkService', () => {
  it('accepts a complete definition', () => {
    expect(codes(service())).toEqual([]);
    expect(
      codes(
        service({
          cwd: '/home/user/web',
          port: 5173,
          health: { kind: 'port' },
          projectId: 'p1',
          start: 'manual',
          variables: [
            { name: 'NODE_ENV', value: 'development' },
            { name: 'API_TOKEN', secret: true },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('needs a name, unique whatever its letter case, and a command', () => {
    expect(codes(service({ name: ' ', command: '' }))).toEqual([
      ['name', 'name-missing'],
      ['command', 'command-missing'],
    ]);
    expect(codes(service({ name: 'tunnel' }), [service({ id: 'svc-2' })])).toEqual([
      ['name', 'name-taken'],
    ]);
    // Editing a service does not clash with itself.
    expect(codes(service(), [service()])).toEqual([]);
  });

  it('takes a port from 1 to 65535', () => {
    for (const port of [0, 65536, 80.5, -1]) {
      expect(codes(service({ port }))).toEqual([['port', 'port-invalid']]);
    }
    expect(codes(service({ port: 1 }))).toEqual([]);
    expect(codes(service({ port: 65535 }))).toEqual([]);
  });

  it('needs what its health check reads', () => {
    expect(codes(service({ health: { kind: 'port' } }))).toEqual([['health', 'health-needs-port']]);
    expect(codes(service({ health: { kind: 'output', pattern: '' } }))).toEqual([
      ['health', 'health-pattern-missing'],
    ]);
    expect(codes(service({ health: { kind: 'output', pattern: 'ready (in' } }))).toEqual([
      ['health', 'health-pattern-invalid'],
    ]);
    expect(codes(service({ health: { kind: 'output', pattern: 'ready in \\d+' } }))).toEqual([]);
    expect(codes(service({ health: { kind: 'command', command: ' ' } }))).toEqual([
      ['health', 'health-command-missing'],
    ]);
  });

  it('takes environment variables with names a shell accepts, each once', () => {
    expect(
      codes(
        service({
          variables: [
            { name: '1PORT', value: '1' },
            { name: 'API-KEY', value: 'x' },
            { name: 'MODE', value: 'a' },
            { name: 'MODE', value: 'b' },
          ],
        }),
      ),
    ).toEqual([
      ['variables', 'variable-name-invalid'],
      ['variables', 'variable-name-invalid'],
      ['variables', 'variable-repeated'],
    ]);
    const problems = checkService(service({ variables: [{ name: 'API-KEY', value: 'x' }] }), {
      others: [],
      projectIds: [],
    });
    expect(problems[0]?.params).toEqual({ name: 'API-KEY' });
  });

  it('waits for a valid port, or for a pattern in the output of another service it knows', () => {
    const db = service({ id: 'db', name: 'Database' });
    const check = (waitFor: Service['waitFor']) =>
      checkService(service({ ...(waitFor !== undefined ? { waitFor } : {}) }), {
        others: [db],
        projectIds: [],
      }).map((p) => p.code);
    expect(check({ kind: 'port', port: 5432 })).toEqual([]);
    expect(check({ kind: 'port', port: 0 })).toEqual(['wait-port-invalid']);
    expect(check({ kind: 'output', service: 'db', pattern: 'ready to accept' })).toEqual([]);
    expect(check({ kind: 'output', service: 'gone', pattern: 'ready' })).toEqual([
      'wait-service-unknown',
    ]);
    expect(check({ kind: 'output', service: 'svc-1', pattern: 'ready' })).toEqual([
      'wait-service-unknown',
    ]);
    expect(check({ kind: 'output', service: 'db', pattern: '(' })).toEqual([
      'wait-pattern-invalid',
    ]);
    expect(check({ kind: 'output', service: 'db', pattern: ' ' })).toEqual([
      'wait-pattern-invalid',
    ]);
  });

  it('belongs to a project that exists, or to none', () => {
    expect(codes(service({ projectId: 'gone' }))).toEqual([['project', 'project-unknown']]);
  });
});

describe('splitSecrets', () => {
  it('keeps the secret values out of the definition, each under a key of its own', () => {
    const draft: ServiceDraft = {
      ...service({ id: 'svc-9' }),
      variables: [
        { name: 'NODE_ENV', value: 'development' },
        { name: 'API_TOKEN', value: 'fabricated-token', secret: true },
        { name: 'DB_PASSWORD', secret: true },
      ],
    };
    const { service: kept, secrets } = splitSecrets(draft);
    expect(kept.variables).toEqual([
      { name: 'NODE_ENV', value: 'development' },
      { name: 'API_TOKEN', secret: true },
      { name: 'DB_PASSWORD', secret: true },
    ]);
    expect(JSON.stringify(kept)).not.toContain('fabricated-token');
    // A secret left empty keeps what is stored: only those given are written.
    expect(secrets).toEqual([
      { key: 'dranops/service/svc-9/API_TOKEN', value: 'fabricated-token' },
    ]);
    expect(secretKey('svc-9', 'DB_PASSWORD')).toBe('dranops/service/svc-9/DB_PASSWORD');
  });
});

describe('serviceEnvironment', () => {
  it('gives the variables to the process, secrets read from where they are kept', () => {
    const env = serviceEnvironment(
      service({
        variables: [
          { name: 'NODE_ENV', value: 'development' },
          { name: 'API_TOKEN', secret: true },
        ],
      }),
      new Map([['dranops/service/svc-1/API_TOKEN', 'fabricated-token']]),
    );
    expect(env).toEqual({
      ok: true,
      value: { NODE_ENV: 'development', API_TOKEN: 'fabricated-token' },
    });
  });

  it('refuses to start without a secret it needs, and names it', () => {
    expect(
      serviceEnvironment(service({ variables: [{ name: 'API_TOKEN', secret: true }] }), new Map()),
    ).toEqual({ ok: false, error: 'API_TOKEN' });
  });
});

describe('servicesSpec', () => {
  it('stores a definition, and refuses one that holds a secret value', () => {
    const svc = service({ variables: [{ name: 'API_TOKEN', secret: true }] });
    expect(servicesSpec.validate(svc).ok).toBe(true);
    expect(
      servicesSpec.validate(
        service({ variables: [{ name: 'API_TOKEN', secret: true, value: 'fabricated' }] }),
      ).ok,
    ).toBe(false);
    expect(servicesSpec.validate({ ...svc, health: { kind: 'guess' } }).ok).toBe(false);
    expect(servicesSpec.validate({ ...svc, waitFor: { kind: 'port', port: 5432 } }).ok).toBe(true);
    expect(
      servicesSpec.validate({ ...svc, waitFor: { kind: 'output', service: 'db', pattern: 'ok' } })
        .ok,
    ).toBe(true);
    expect(servicesSpec.validate({ ...svc, waitFor: { kind: 'output' } }).ok).toBe(false);
  });
});
