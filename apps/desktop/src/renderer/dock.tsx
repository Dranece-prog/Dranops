// The orchestrator, docked at the bottom of the window: one per application,
// out of the instance list. It reads and proposes; what it proposes waits as a
// card, as any agent's proposal does.

import type { InstanceView, LaunchView, WorkspaceView } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { TerminalPane } from './terminal-pane.js';
import type { TerminalViews } from './terminal-views.js';
import type { DesktopApi } from '../shared/contract.js';

export type DockState =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'starting';
      readonly key: string;
      readonly terminalId: string;
      readonly running: boolean;
    }
  | {
      readonly kind: 'session';
      readonly key: string;
      readonly terminalId: string;
      readonly running: boolean;
      readonly status: string;
    }
  | { readonly kind: 'closed'; readonly key: string; readonly status: string };

const docked = (launch: LaunchView) => launch.choice.role === 'orchestrator';

/** Where the orchestrator is: not started, starting, in a terminal of the app, or closed. */
export function dockState(instances: readonly InstanceView[], workspace: WorkspaceView): DockState {
  const orchestrator = instances.find((i) => i.role === 'orchestrator');
  if (orchestrator === undefined) {
    const launch = workspace.launches.find(docked);
    return launch === undefined
      ? { kind: 'none' }
      : {
          kind: 'starting',
          key: launch.instanceId,
          terminalId: launch.terminalId,
          running: launch.running,
        };
  }
  const session = workspace.instances[orchestrator.key]?.session;
  return session === undefined
    ? { kind: 'closed', key: orchestrator.key, status: orchestrator.status }
    : {
        kind: 'session',
        key: orchestrator.key,
        terminalId: session.terminalId,
        running: session.running,
        status: orchestrator.status,
      };
}

/** The lists without the orchestrator, which the dock shows. */
export function notDocked(
  instances: readonly InstanceView[],
  launches: readonly LaunchView[],
): { readonly instances: InstanceView[]; readonly launches: LaunchView[] } {
  return {
    instances: instances.filter((i) => i.role !== 'orchestrator'),
    launches: launches.filter((l) => !docked(l)),
  };
}

export function OrchestratorBar({
  state,
  open,
  t,
  onStart,
  onResume,
  onToggle,
}: {
  readonly state: DockState;
  readonly open: boolean;
  readonly t: Translate;
  readonly onStart: () => void;
  readonly onResume: (key: string) => void;
  readonly onToggle: () => void;
}) {
  const asks =
    (state.kind === 'session' || state.kind === 'closed') && state.status.startsWith('needs-you');
  const shown = state.kind === 'session' || state.kind === 'starting';
  return (
    <div className="dock-bar">
      <strong>{t('dock.heading')}</strong>{' '}
      {asks && <span className="tag needs-you">{t('dock.needs-you')}</span>}{' '}
      <span className="muted" title={t('dock.explain')}>
        {t('dock.explain')}
      </span>{' '}
      {state.kind === 'none' && (
        <button type="button" className="action primary" onClick={onStart}>
          {t('dock.start')}
        </button>
      )}
      {state.kind === 'closed' && (
        <button
          type="button"
          className="action"
          onClick={() => {
            onResume(state.key);
          }}
        >
          {t('dock.resume')}
        </button>
      )}
      {shown && (
        <button type="button" className="action" aria-expanded={open} onClick={onToggle}>
          {open ? t('dock.hide') : t('dock.show')}
        </button>
      )}
    </div>
  );
}

/** In the header, while the orchestrator has no terminal: what starts or resumes it. */
export function OrchestratorButton({
  state,
  t,
  onStart,
  onResume,
}: {
  readonly state: DockState;
  readonly t: Translate;
  readonly onStart: () => void;
  readonly onResume: (key: string) => void;
}) {
  if (state.kind !== 'none' && state.kind !== 'closed') return null;
  const asks = state.kind === 'closed' && state.status.startsWith('needs-you');
  return (
    <button
      type="button"
      className={asks ? 'action attention' : 'action'}
      title={t('dock.explain')}
      onClick={() => {
        if (state.kind === 'closed') onResume(state.key);
        else onStart();
      }}
    >
      {t(state.kind === 'closed' ? 'dock.resume' : 'dock.start')}
    </button>
  );
}

/** At the bottom of the window, while the orchestrator's terminal is there. */
export function OrchestratorDock({
  state,
  open,
  views,
  api,
  t,
  onStart,
  onResume,
  onToggle,
}: {
  readonly state: DockState;
  readonly open: boolean;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  readonly t: Translate;
  readonly onStart: () => void;
  readonly onResume: (key: string) => void;
  readonly onToggle: () => void;
}) {
  const terminal = state.kind === 'session' || state.kind === 'starting' ? state : undefined;
  if (terminal === undefined) return null;
  return (
    <section className="dock" aria-label={t('dock.heading')}>
      <OrchestratorBar
        state={state}
        open={open}
        t={t}
        onStart={onStart}
        onResume={onResume}
        onToggle={onToggle}
      />
      {open && (
        <div className="dock-body terminal-body">
          {!terminal.running && <p className="muted terminal-note">{t('session.ended')}</p>}
          <TerminalPane id={terminal.terminalId} views={views} api={api} wsl={false} t={t} />
        </div>
      )}
    </section>
  );
}
