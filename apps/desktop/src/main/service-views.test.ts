import { HOST, wsl, type Project, type Service } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { runViews, serviceViews } from './service-views.js';

const NOW = '2026-01-01T10:00:00.000Z';

const project = (id: string, key: string, extra: Partial<Project> = {}): Project => ({
  id,
  key,
  name: key.toLowerCase(),
  environment: HOST,
  path: `C:\\work\\${key.toLowerCase()}`,
  createdAt: NOW,
  ...extra,
});

const service = (id: string, extra: Partial<Service> = {}): Service => ({
  id,
  name: id,
  command: `run ${id}`,
  variables: [],
  start: 'manual',
  health: { kind: 'process' },
  createdAt: NOW,
  ...extra,
});

describe('serviceViews', () => {
  it("shows each definition with its project's key and side, and its secrets by name only", () => {
    const views = serviceViews(
      [
        service('tunnel', {
          start: 'startup',
          variables: [
            { name: 'MODE', value: 'dev' },
            { name: 'API_TOKEN', secret: true },
          ],
        }),
        service('dev', {
          projectId: 'p2',
          port: 5173,
          health: { kind: 'port' },
          waitFor: { kind: 'output', service: 'tunnel', pattern: 'ready' },
        }),
        service('old', { projectId: 'gone' }),
      ],
      [project('p1', 'API'), project('p2', 'WEB', { environment: wsl('Ubuntu-22.04') })],
    );
    expect(views).toEqual([
      {
        id: 'tunnel',
        name: 'tunnel',
        command: 'run tunnel',
        start: 'startup',
        health: { kind: 'process' },
        side: 'host',
        variables: [
          { name: 'MODE', value: 'dev' },
          { name: 'API_TOKEN', secret: true },
        ],
      },
      {
        id: 'dev',
        name: 'dev',
        command: 'run dev',
        start: 'manual',
        health: { kind: 'port' },
        port: 5173,
        waitFor: { kind: 'output', service: 'tunnel', pattern: 'ready' },
        projectKey: 'WEB',
        side: 'wsl:Ubuntu-22.04',
        variables: [],
      },
      {
        id: 'old',
        name: 'old',
        command: 'run old',
        start: 'manual',
        health: { kind: 'process' },
        side: 'host',
        variables: [],
        projectMissing: true,
      },
    ]);
  });
});

describe('runViews', () => {
  it('says where each service stands, and why it fails in words the window translates', () => {
    expect(
      runViews([
        {
          id: 'a',
          state: 'running',
          terminalId: 'service-a-1',
          startedAt: NOW,
          health: { state: 'healthy' },
        },
        {
          id: 'b',
          state: 'exited',
          terminalId: 'service-b-2',
          startedAt: NOW,
          endedAt: NOW,
          exitCode: 255,
          health: { state: 'failing', reason: { code: 'exited', params: { code: '255' } } },
        },
        { id: 'c', state: 'waiting', waitingSince: NOW, health: { state: 'starting' } },
      ]),
    ).toEqual([
      { id: 'a', state: 'running', terminalId: 'service-a-1', since: NOW, health: 'healthy' },
      {
        id: 'b',
        state: 'exited',
        terminalId: 'service-b-2',
        since: NOW,
        health: 'failing',
        reason: { key: 'health.exited', params: { code: '255' } },
      },
      { id: 'c', state: 'waiting', since: NOW, health: 'starting' },
    ]);
  });
});
