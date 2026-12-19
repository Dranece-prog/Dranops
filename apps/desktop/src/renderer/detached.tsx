// A window of its own showing one terminal of an instance (its session or one
// of its shells), the journal, or a ticket's detail. Closing it, or "Put
// back", shows it in the main window again.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  VIEW_WINDOW_KEY,
  type DesktopApi,
  type InstanceTerminals,
  type JournalView,
  type Message,
  type Overview,
  type TicketDetail,
  type WorkspaceView,
} from '../shared/contract.js';
import { instanceLabel } from '../shared/format.js';
import { translator, type Translate } from '../shared/i18n.js';
import { JournalDialog } from './journal.js';
import { TerminalPane } from './terminal-pane.js';
import { TerminalViews } from './terminal-views.js';
import { TicketDetailView } from './tickets.js';
import { Data } from './views.js';
import { folderName } from './workspace-state.js';

/** What this window shows, from its address; undefined for the main window. */
export function detachedTarget(search: string): { key: string; pane: string } | undefined {
  const query = new URLSearchParams(search);
  const key = query.get('detached');
  const pane = query.get('pane');
  return key !== null && key !== '' && pane !== null && pane !== '' ? { key, pane } : undefined;
}

export const VIEW_KEY = VIEW_WINDOW_KEY;

export type DetachedViewKind =
  { readonly kind: 'journal' } | { readonly kind: 'ticket'; readonly id: string };

/** The view a window shows, when it shows one rather than a terminal. */
export function detachedView(target: {
  readonly key: string;
  readonly pane: string;
}): DetachedViewKind | undefined {
  if (target.key !== VIEW_KEY) return undefined;
  if (target.pane === 'journal') return { kind: 'journal' };
  if (target.pane.startsWith('ticket:') && target.pane.length > 'ticket:'.length) {
    return { kind: 'ticket', id: target.pane.slice('ticket:'.length) };
  }
  return undefined;
}

function DetachedJournal({ api, t }: { readonly api: DesktopApi; readonly t: Translate }) {
  const [view, setView] = useState<JournalView | undefined>();
  // The day shown, for the re-reads that follow the main window's passes.
  const day = useRef<string | undefined>(undefined);
  const read = useCallback(
    (wanted: string | undefined) => {
      day.current = wanted;
      void api.invoke('journal:get', wanted).then((next) => {
        day.current = next.day;
        setView(next);
      });
    },
    [api],
  );
  useEffect(() => {
    read(undefined);
    // What changes elsewhere shows here at the next pass.
    return api.on('overview:update', () => {
      read(day.current);
    });
  }, [api, read]);
  return (
    <JournalDialog
      view={view}
      t={t}
      inline
      onDay={read}
      onAdd={async (kind, text, day) => {
        const outcome = await api.invoke('journal:add', kind, text, day);
        if (outcome.ok) read(day);
        return outcome;
      }}
      onTick={(id) => {
        void api.invoke('journal:tick', id).then(() => {
          read(view?.day);
        });
      }}
      onOpen={(key) => {
        void api.invoke('window:show-instance', key);
      }}
      onClose={() => undefined}
    />
  );
}

function DetachedTicket({
  api,
  id,
  overview,
  t,
}: {
  readonly api: DesktopApi;
  readonly id: string;
  readonly overview: Overview | undefined;
  readonly t: Translate;
}) {
  const [detail, setDetail] = useState<
    { readonly detail?: TicketDetail; readonly error?: Message } | undefined
  >();
  useEffect(() => {
    void api.invoke('ticket:detail', id).then((result) => {
      setDetail(result.ok ? { detail: result.detail } : { error: result.error });
    });
  }, [api, id]);
  const ticket = overview?.tickets.find((tk) => tk.id === id);
  if (overview === undefined) return null;
  if (ticket === undefined) return <p className="empty">{t('tickets.empty')}</p>;
  return (
    <TicketDetailView
      ticket={ticket}
      detail={detail?.detail}
      error={detail?.error ? t(detail.error.key, detail.error.params) : undefined}
      t={t}
      notes={overview.written.filter((n) => n.ticketId === ticket.id)}
      canStart={false}
      onStart={() => undefined}
      onSelectInstance={(key) => {
        void api.invoke('window:show-instance', key);
      }}
    />
  );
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
  const viewKind = detachedView(target);
  const instance = overview?.instances.find((i) => i.key === target.key);
  const shown = detachedTerminal(workspace?.instances[target.key], target.pane);
  const label = instance ? instanceLabel(instance, t) : target.key;
  const title =
    viewKind?.kind === 'journal'
      ? t('journal.open')
      : viewKind?.kind === 'ticket'
        ? viewKind.id
        : shown?.name !== undefined
          ? `${label} · ${shown.name}`
          : label;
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
      {viewKind?.kind === 'journal' ? (
        <DetachedJournal api={api} t={t} />
      ) : viewKind?.kind === 'ticket' ? (
        <div className="detached-view">
          <DetachedTicket api={api} id={viewKind.id} overview={overview} t={t} />
        </div>
      ) : workspace === undefined ? null : shown ? (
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
