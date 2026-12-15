import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ServiceRunView, ServiceView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import {
  emptyForm,
  formDraft,
  formOf,
  ServiceDetail,
  ServiceEditor,
  ServiceList,
  serviceLine,
} from './services.js';

const en = translator('en');
const fr = translator('fr');
const noop = () => undefined;
const NOW = '2026-01-01T10:00:00.000Z';

const TUNNEL: ServiceView = {
  id: 'svc-tunnel',
  name: 'Database tunnel',
  command: 'ssh -N -L 5433:db.example.com:5432 bastion',
  start: 'startup',
  health: { kind: 'process' },
  port: 5433,
  side: 'host',
  variables: [],
};

const WEB: ServiceView = {
  id: 'svc-web',
  name: 'Web dev server',
  command: 'npm run dev',
  start: 'manual',
  health: { kind: 'port' },
  port: 5173,
  waitFor: { kind: 'port', port: 5433 },
  projectKey: 'WEB',
  side: 'wsl:Ubuntu-22.04',
  variables: [
    { name: 'NODE_ENV', value: 'development' },
    { name: 'API_TOKEN', secret: true },
  ],
};

const RUNS: readonly ServiceRunView[] = [
  {
    id: 'svc-tunnel',
    state: 'running',
    terminalId: 'service-svc-tunnel-1',
    since: NOW,
    health: 'healthy',
  },
  {
    id: 'svc-web',
    state: 'running',
    terminalId: 'service-svc-web-1',
    since: NOW,
    health: 'failing',
    reason: { key: 'health.port-closed', params: { port: '5173' } },
  },
];

describe('serviceLine', () => {
  it('says where a service stands, and why it fails', () => {
    expect(serviceLine(RUNS[0], en)).toBe('Healthy');
    expect(serviceLine(RUNS[1], en)).toBe('Failing: port 5173 does not answer');
    expect(serviceLine(RUNS[1], fr)).toBe('En panne : le port 5173 ne répond pas');
    expect(serviceLine({ id: 'x', state: 'waiting', since: NOW, health: 'starting' }, en)).toBe(
      'Waiting before it starts',
    );
    expect(serviceLine(undefined, en)).toBe('Stopped');
  });
});

describe('ServiceList', () => {
  it('lists each service with its indicator and its project', () => {
    const markup = renderToStaticMarkup(
      <ServiceList
        services={[TUNNEL, WEB]}
        runs={RUNS}
        selected={undefined}
        t={en}
        onSelect={noop}
        onNew={noop}
      />,
    );
    expect(markup).toContain('Database tunnel');
    expect(markup).toContain('health-healthy');
    expect(markup).toContain('health-failing');
    expect(markup).toContain('WEB');
    expect(markup).toContain('Failing: port 5173 does not answer');
  });

  it('says when there is none', () => {
    const markup = renderToStaticMarkup(
      <ServiceList
        services={[]}
        runs={[]}
        selected={undefined}
        t={en}
        onSelect={noop}
        onNew={noop}
      />,
    );
    expect(markup).toContain('No service yet.');
  });
});

describe('ServiceDetail', () => {
  it('shows the command, its side, its secrets by name only, and stop while it runs', () => {
    const markup = renderToStaticMarkup(
      <ServiceDetail service={WEB} run={RUNS[1]} t={en} actions={ACTIONS} logs={null} />,
    );
    expect(markup).toContain('npm run dev');
    expect(markup).toContain('wsl:Ubuntu-22.04');
    expect(markup).toContain('NODE_ENV=development');
    expect(markup).toContain('API_TOKEN (secret)');
    expect(markup).toContain('Waits for port 5433');
    expect(markup).toContain('>Stop<');
    expect(markup).toContain('>Restart<');
    expect(markup).not.toContain('>Start<');
  });

  it('offers to start a stopped service', () => {
    const markup = renderToStaticMarkup(
      <ServiceDetail service={TUNNEL} run={undefined} t={en} actions={ACTIONS} logs={null} />,
    );
    expect(markup).toContain('>Start<');
    expect(markup).not.toContain('>Stop<');
  });
});

describe('the editor form', () => {
  it('starts from a definition, a secret with an empty field that keeps it', () => {
    const form = formOf(WEB);
    expect(form.variables).toEqual([
      { name: 'NODE_ENV', value: 'development', secret: false, kept: false },
      { name: 'API_TOKEN', value: '', secret: true, kept: true },
    ]);
    expect(formDraft(form)).toEqual({
      id: 'svc-web',
      name: 'Web dev server',
      command: 'npm run dev',
      start: 'manual',
      health: { kind: 'port' },
      port: 5173,
      waitFor: { kind: 'port', port: 5433 },
      projectKey: 'WEB',
      variables: [
        { name: 'NODE_ENV', value: 'development' },
        { name: 'API_TOKEN', secret: true },
      ],
    });
  });

  it('turns what was typed into a draft: numbers, a new secret, no empty rows', () => {
    const form = {
      ...emptyForm(),
      name: ' Tunnel ',
      command: 'ssh -N host',
      port: '5433',
      health: 'output' as const,
      pattern: 'ready',
      wait: 'output' as const,
      waitService: 'svc-db',
      waitPattern: 'listening',
      variables: [
        { name: 'TOKEN', value: 's3cret', secret: true, kept: false },
        { name: '', value: '', secret: false, kept: false },
      ],
    };
    expect(formDraft(form)).toEqual({
      name: 'Tunnel',
      command: 'ssh -N host',
      start: 'manual',
      health: { kind: 'output', pattern: 'ready' },
      port: 5433,
      waitFor: { kind: 'output', service: 'svc-db', pattern: 'listening' },
      variables: [{ name: 'TOKEN', value: 's3cret', secret: true }],
    });
  });

  it('shows a secret as a password field, and the problems by field', () => {
    const markup = renderToStaticMarkup(
      <ServiceEditor
        services={[TUNNEL, WEB]}
        projects={['WEB', 'API']}
        editing={WEB}
        t={en}
        problems={[
          {
            field: 'name',
            message: { key: 'service-problem.name-taken', params: { name: 'Web dev server' } },
          },
        ]}
        onSave={noop}
        onClose={noop}
      />,
    );
    expect(markup).toContain('type="password"');
    expect(markup).toContain('A service is already named Web dev server.');
    expect(markup).toContain('Kept: type to replace');
  });
});

const ACTIONS = {
  start: noop,
  stop: noop,
  restart: noop,
  edit: noop,
  remove: noop,
};
