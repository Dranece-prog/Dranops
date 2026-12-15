import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView, LaunchView, WorkspaceView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { dockState, notDocked, OrchestratorBar } from './dock.js';

const en = translator('en');
const fr = translator('fr');
const noop = () => undefined;

const view = (key: string, extra: Partial<InstanceView> = {}): InstanceView => ({
  key,
  instanceId: key,
  sessionId: `s-${key}`,
  environment: 'host',
  status: 'idle',
  ...extra,
});
const ORCHESTRATOR = view('o1', { role: 'orchestrator' });
const empty: WorkspaceView = { instances: {}, launches: [] };
const launch = (instanceId: string, role?: 'orchestrator'): LaunchView => ({
  instanceId,
  terminalId: `session-${instanceId}`,
  running: true,
  label: '',
  choice: role !== undefined ? { role } : { ticket: 'WEB-1' },
});

describe('dockState', () => {
  it('offers to start the orchestrator when there is none', () => {
    expect(dockState([view('a')], empty)).toEqual({ kind: 'none' });
  });

  it('shows its launch until it is listed', () => {
    const workspace = { instances: {}, launches: [launch('a'), launch('o2', 'orchestrator')] };
    expect(dockState([view('a')], workspace)).toEqual({
      kind: 'starting',
      key: 'o2',
      terminalId: 'session-o2',
      running: true,
    });
  });

  it('shows its session while the app holds it, and offers to resume it otherwise', () => {
    const held: WorkspaceView = {
      instances: {
        o1: {
          session: { terminalId: 'session-o1', running: true, ready: false },
          shells: [],
          active: 'session',
        },
      },
      launches: [],
    };
    expect(dockState([view('a'), ORCHESTRATOR], held)).toEqual({
      kind: 'session',
      key: 'o1',
      terminalId: 'session-o1',
      running: true,
      status: 'idle',
    });
    expect(dockState([ORCHESTRATOR], empty)).toEqual({ kind: 'closed', key: 'o1', status: 'idle' });
  });
});

describe('notDocked', () => {
  it('leaves the orchestrator and its launch out of the lists', () => {
    const lists = notDocked(
      [view('a'), ORCHESTRATOR, view('m', { role: 'master' })],
      [launch('a'), launch('o2', 'orchestrator')],
    );
    expect(lists.instances.map((i) => i.key)).toEqual(['a', 'm']);
    expect(lists.launches.map((l) => l.instanceId)).toEqual(['a']);
  });
});

describe('OrchestratorBar', () => {
  it('says what the orchestrator does, and starts it', () => {
    const markup = renderToStaticMarkup(
      <OrchestratorBar
        state={{ kind: 'none' }}
        open={false}
        t={en}
        onStart={noop}
        onResume={noop}
        onToggle={noop}
      />,
    );
    expect(markup).toContain('Orchestrator');
    expect(markup).toContain('reads and proposes, and never changes a file');
    expect(markup).toContain('Start the orchestrator');
  });

  it('resumes it, in French too', () => {
    const markup = renderToStaticMarkup(
      <OrchestratorBar
        state={{ kind: 'closed', key: 'o1', status: 'idle' }}
        open={false}
        t={fr}
        onStart={noop}
        onResume={noop}
        onToggle={noop}
      />,
    );
    expect(markup).toContain('Orchestrateur');
    expect(markup).toContain('Reprendre l’orchestrateur');
  });
});
