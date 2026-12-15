import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { servicesSpec, type SecretStore, type Service } from '@dranops/core';
import { FileStore } from '@dranops/node';
import { afterEach, describe, expect, it } from 'vitest';

import {
  draftFromView,
  problemViews,
  removeService,
  saveService,
  type ServiceActionContext,
} from './service-actions.js';

const NOW = '2026-01-01T10:00:00.000Z';
const SECRET = 'fabricated-token-7f3a';

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function setup(options: { failSecrets?: boolean } = {}) {
  dir = mkdtempSync(path.join(tmpdir(), 'dranops-services-'));
  const store = new FileStore(dir);
  const kept = new Map<string, string>();
  const secrets: SecretStore = {
    read: (keys) =>
      Promise.resolve(new Map(keys.flatMap((k) => (kept.has(k) ? [[k, kept.get(k) ?? '']] : [])))),
    write: (entries) => {
      if (options.failSecrets === true) {
        return Promise.reject(new Error('The Windows credential store could not be used: x'));
      }
      for (const e of entries) kept.set(e.key, e.value);
      return Promise.resolve();
    },
    remove: (keys) => {
      for (const k of keys) kept.delete(k);
      return Promise.resolve();
    },
  };
  let ids = 0;
  const ctx: ServiceActionContext = {
    services: async () => {
      const loaded = await store.load(servicesSpec);
      return loaded.ok ? loaded.value : [];
    },
    write: async (apply) => {
      const result = await store.update(servicesSpec, (items) => apply(items));
      return result.ok
        ? { ok: true }
        : { ok: false, error: { key: 'error.store', params: { reason: result.error } } };
    },
    projectIds: () => Promise.resolve(['p1']),
    secrets,
    newId: () => `svc-${String((ids += 1))}`,
    now: () => NOW,
  };
  const file = () => readFileSync(path.join(dir ?? '', 'services.json'), 'utf8');
  return { ctx, kept, file };
}

const draft = {
  name: 'Tunnel',
  command: 'ssh -N -L 5433:db:5432 bastion',
  start: 'startup',
  health: { kind: 'process' },
  variables: [
    { name: 'MODE', value: 'dev' },
    { name: 'API_TOKEN', value: SECRET, secret: true },
  ],
};

describe('saveService', () => {
  it('stores the definition without its secret, which goes to the credential store', async () => {
    const t = setup();
    expect(await saveService(t.ctx, draft)).toEqual({ ok: true, id: 'svc-1' });
    expect(t.file()).not.toContain(SECRET);
    expect(t.file()).toContain('API_TOKEN');
    expect(t.kept.get('dranops/service/svc-1/API_TOKEN')).toBe(SECRET);
    const [stored] = await t.ctx.services();
    expect(stored).toEqual({
      id: 'svc-1',
      name: 'Tunnel',
      command: 'ssh -N -L 5433:db:5432 bastion',
      start: 'startup',
      health: { kind: 'process' },
      variables: [
        { name: 'MODE', value: 'dev' },
        { name: 'API_TOKEN', secret: true },
      ],
      createdAt: NOW,
    } satisfies Service);
  });

  it('keeps what a service waits for: a port, or the output of another service', async () => {
    // Seen in validation: the wait was dropped on save, and the service started at once.
    const t = setup();
    await saveService(t.ctx, { ...draft, variables: [] });
    await saveService(t.ctx, {
      ...draft,
      name: 'API',
      variables: [],
      waitFor: { kind: 'port', port: 5433 },
    });
    await saveService(t.ctx, {
      ...draft,
      name: 'Web',
      variables: [],
      waitFor: { kind: 'output', service: 'svc-1', pattern: 'ready' },
    });
    const stored = await t.ctx.services();
    expect(stored.map((s) => s.waitFor)).toEqual([
      undefined,
      { kind: 'port', port: 5433 },
      { kind: 'output', service: 'svc-1', pattern: 'ready' },
    ]);
    expect(
      await saveService(t.ctx, {
        ...draft,
        name: 'Docs',
        variables: [],
        waitFor: { kind: 'output', service: 'svc-9', pattern: 'ready' },
      }),
    ).toMatchObject({ ok: false, problems: [{ field: 'wait', code: 'wait-service-unknown' }] });
  });

  it('keeps a secret when it is edited without a new value', async () => {
    const t = setup();
    await saveService(t.ctx, draft);
    expect(
      await saveService(t.ctx, {
        ...draft,
        id: 'svc-1',
        command: 'ssh -N bastion',
        variables: [{ name: 'API_TOKEN', secret: true }],
      }),
    ).toEqual({ ok: true, id: 'svc-1' });
    expect(t.kept.get('dranops/service/svc-1/API_TOKEN')).toBe(SECRET);
    expect((await t.ctx.services())[0]?.command).toBe('ssh -N bastion');
    expect((await t.ctx.services())[0]?.createdAt).toBe(NOW);
  });

  it('removes the secret of a variable that is no longer secret, or no longer there', async () => {
    const t = setup();
    await saveService(t.ctx, draft);
    await saveService(t.ctx, {
      ...draft,
      id: 'svc-1',
      variables: [{ name: 'MODE', value: 'dev' }],
    });
    expect(t.kept.size).toBe(0);
  });

  it('says what is wrong, field by field, and stores nothing', async () => {
    const t = setup();
    expect(await saveService(t.ctx, { ...draft, name: '', port: 70000 })).toEqual({
      ok: false,
      problems: [
        { field: 'name', code: 'name-missing' },
        { field: 'port', code: 'port-invalid' },
      ],
    });
    expect(await t.ctx.services()).toEqual([]);
    expect(t.kept.size).toBe(0);
  });

  it('refuses what is not a definition at all', async () => {
    const t = setup();
    expect(await saveService(t.ctx, { name: 'x', health: { kind: 'guess' } })).toMatchObject({
      ok: false,
      error: { key: 'service.invalid' },
    });
  });

  it('stores nothing when the secret cannot be kept', async () => {
    const t = setup({ failSecrets: true });
    expect(await saveService(t.ctx, draft)).toEqual({
      ok: false,
      error: {
        key: 'service.secrets-unavailable',
        params: { reason: 'The Windows credential store could not be used: x' },
      },
    });
    expect(await t.ctx.services()).toEqual([]);
  });
});

describe('removeService', () => {
  it('removes the definition and its secrets', async () => {
    const t = setup();
    await saveService(t.ctx, draft);
    expect(await removeService(t.ctx, 'svc-1')).toEqual({ ok: true });
    expect(await t.ctx.services()).toEqual([]);
    expect(t.kept.size).toBe(0);
  });
});

describe('draftFromView', () => {
  it('finds the project by its key, and keeps one it does not know for the check to name', () => {
    const projects = [{ id: 'p1', key: 'WEB' }];
    expect(draftFromView({ name: 'x', projectKey: 'web' }, projects)).toEqual({
      name: 'x',
      projectId: 'p1',
    });
    expect(draftFromView({ name: 'x', projectKey: 'NOPE' }, projects)).toEqual({
      name: 'x',
      projectId: 'NOPE',
    });
    expect(draftFromView({ name: 'x' }, projects)).toEqual({ name: 'x' });
  });
});

describe('problemViews', () => {
  it('turns each problem into a message of the window, by field', () => {
    expect(
      problemViews([
        { field: 'name', code: 'name-taken', params: { name: 'Tunnel' } },
        { field: 'wait', code: 'wait-service-unknown' },
      ]),
    ).toEqual([
      { field: 'name', message: { key: 'service-problem.name-taken', params: { name: 'Tunnel' } } },
      { field: 'wait', message: { key: 'service-problem.wait-service-unknown' } },
    ]);
  });
});
