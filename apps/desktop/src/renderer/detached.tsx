// A window of its own showing one terminal of an instance: its session or one
// of its shells. Closing it, or "Put back", shows the terminal in the main
// window again.

import { useEffect, useMemo, useState } from 'react';

import type { DesktopApi, InstanceTerminals, Overview, WorkspaceView } from '../shared/contract.js';
import { instanceLabel } from '../shared/format.js';
import { translator } from '../shared/i18n.js';
import { TerminalPane } from './terminal-pane.js';
import { TerminalViews } from './terminal-views.js';
import { Data } from './views.js';
import { folderName } from './workspace-state.js';

/** What this window shows, from its address; undefined for the main window. */
export function detachedTarget(search: string): { key: string; pane: string } | undefined {
  const query = new URLSearchParams(search);
  const key = query.get('detached');
  const pane = query.get('pane');
  return key !== null && key !== '' && pane !== null && pane !== '' ? { key, pane } : undefined;
}

export interface DetachedTerminalView {
  readonly terminalId: string;
  readonly running: boolean;
  /** A shell's name, or its folder's. */
  readonly name?: string;
  readonly ssh?: string;
}

/** The terminal a pane names among an instance's terminals. */
export function detachedTerminal(
  terminals: InstanceTerminals | undefined,
  pane: string,
): DetachedTerminalView | undefined {
  if (terminals === undefined) return undefined;
  if (pane === 'session') {
    const session = terminals.session;
    return session ? { terminalId: session.terminalId, running: session.running } : undefined;
  }
  const shell = terminals.shells.find((s) => s.id === pane);
  if (shell === undefined) return undefined;
  return {
    terminalId: shell.terminalId,
    running: shell.running,
    name: shell.name ?? folderName(shell.cwd),
    ...(shell.ssh !== undefined ? { ssh: shell.ssh } : {}),
  };
}

export function DetachedApp({
  api,
  target,
}: {
  readonly api: DesktopApi;
  readonly target: { readonly key: string; readonly pane: string };
}) {
  const views = useMemo(() => new TerminalViews(api), [api]);
  const [overview, setOverview] = useState<Overview | undefined>();
  const [workspace, setWorkspace] = useState<WorkspaceView | undefined>();
  useEffect(() => {
    void api.invoke('overview:get').then(setOverview);
    void api.invoke('workspace:get').then(setWorkspace);
    const stopOverview = api.on('overview:update', setOverview);
    const stopWorkspace = api.on('workspace:update', setWorkspace);
    return () => {
      stopOverview();
      stopWorkspace();
    };
  }, [api]);
  const t = translator(overview?.language ?? 'en', overview?.pseudo);
  const instance = overview?.instances.find((i) => i.key === target.key);
  const shown = detachedTerminal(workspace?.instances[target.key], target.pane);
  const label = instance ? instanceLabel(instance, t) : target.key;
  const title = shown?.name !== undefined ? `${label} · ${shown.name}` : label;
  useEffect(() => {
    document.title = `${title} — Dranops`;
  }, [title]);
  return (
    <div className="detached">
      <div className="pane-bar">
        <span className="pane-name">
          <Data>{title}</Data>
        </span>
        <button
          type="button"
          className="action"
          onClick={() => {
            void api.invoke('window:bring-back', target.key, target.pane);
          }}
        >
          {t('layout.back')}
        </button>
      </div>
      {workspace === undefined ? null : shown ? (
        <div className="terminal-column">
          {!shown.running && (
            <p className="muted terminal-note">
              {target.pane === 'session' ? t('session.ended') : t('shell.ended')}
            </p>
          )}
          <TerminalPane
            id={shown.terminalId}
            views={views}
            api={api}
            wsl={
              target.pane === 'session'
                ? instance?.environment.startsWith('wsl:') === true
                : instance?.place?.environment.startsWith('wsl:') === true
            }
            t={t}
          />
        </div>
      ) : (
        <p className="empty">{t('session.closed')}</p>
      )}
    </div>
  );
}
