// The terminals of the selected instance: its session, its shells, and the
// actions that start, stop or put it aside; and the form that starts a session.

import { useState } from 'react';

import type {
  DesktopApi,
  InstanceTerminals,
  InstanceView,
  LaunchChoice,
  LaunchView,
  LifecycleAction,
  ProjectView,
  TicketView,
} from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { TerminalPane } from './terminal-pane.js';
import type { TerminalViews } from './terminal-views.js';
import { Data } from './views.js';
import { folderName } from './workspace-state.js';

export interface TerminalActions {
  resume(key: string): void;
  stopSession(key: string): void;
  lifecycle(key: string, action: LifecycleAction, force?: boolean): void;
  openShell(key: string): void;
  closeShell(key: string, shellId: string): void;
  show(key: string, tab: string): void;
  pin(key: string, shellId: string | undefined): void;
}

/** What a refused archive or forget would lose, and the choice to go on or not. */
export interface ForceQuestion {
  readonly key: string;
  readonly action: 'archive' | 'forget';
  /** The worktrees and their changes, as the command line listed them. */
  readonly changes: string;
}

export function ForceConfirm({
  question,
  t,
  onForce,
  onKeep,
}: {
  readonly question: ForceQuestion;
  readonly t: Translate;
  readonly onForce: () => void;
  readonly onKeep: () => void;
}) {
  return (
    <div className="force-confirm" role="alertdialog" aria-label={t('error.uncommitted')}>
      <p>{t('error.uncommitted')}</p>
      <pre>
        <Data>{question.changes}</Data>
      </pre>
      <p className="muted">{t('force.hint')}</p>
      <button type="button" className="action" onClick={onKeep}>
        {t('force.keep')}
      </button>{' '}
      <button type="button" className="action danger" onClick={onForce}>
        {t(question.action === 'archive' ? 'force.archive' : 'force.forget')}
      </button>
    </div>
  );
}

/** A button that asks once more before it acts. */
function ConfirmButton({
  label,
  confirm,
  disabled,
  title,
  onConfirm,
}: {
  readonly label: string;
  readonly confirm: string;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className={asking ? 'action danger' : 'action'}
      disabled={disabled}
      title={title}
      onBlur={() => {
        setAsking(false);
      }}
      onClick={() => {
        if (asking) {
          setAsking(false);
          onConfirm();
        } else {
          setAsking(true);
        }
      }}
    >
      {asking ? confirm : label}
    </button>
  );
}

export function TerminalsPanel({
  instance,
  terminals,
  views,
  api,
  t,
  act,
}: {
  readonly instance: InstanceView;
  readonly terminals: InstanceTerminals | undefined;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  readonly t: Translate;
  readonly act: TerminalActions;
}) {
  const shellWsl = instance.place?.environment.startsWith('wsl:') === true;
  const sessionWsl = instance.environment.startsWith('wsl:');
  const key = instance.key;
  const session = terminals?.session;
  const shells = terminals?.shells ?? [];
  const active = terminals?.active ?? 'session';
  const pinned = shells.find((s) => s.id === terminals?.pinned);
  const shown = shells.find((s) => s.id === active);
  const running = session?.running === true;
  const busy = running ? t('error.session-running') : undefined;

  return (
    <section className="terminals" aria-label={t('tab.session')}>
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={shown === undefined}
          className={shown === undefined ? 'tab selected' : 'tab'}
          onClick={() => {
            act.show(key, 'session');
          }}
        >
          {t('tab.session')}
        </button>
        {shells.map((shell) => (
          <span key={shell.id} className={shell.id === active ? 'tab selected' : 'tab'}>
            <button
              type="button"
              role="tab"
              aria-selected={shell.id === active}
              className="tab-label"
              title={shell.cwd}
              onClick={() => {
                act.show(key, shell.id);
              }}
            >
              <Data>{folderName(shell.cwd)}</Data>
            </button>
            <button
              type="button"
              className="tab-tool"
              title={pinned?.id === shell.id ? t('tab.unpin') : t('tab.pin')}
              aria-label={pinned?.id === shell.id ? t('tab.unpin') : t('tab.pin')}
              aria-pressed={pinned?.id === shell.id}
              onClick={() => {
                act.pin(key, pinned?.id === shell.id ? undefined : shell.id);
              }}
            >
              ⇹
            </button>
            <button
              type="button"
              className="tab-tool"
              title={t('tab.close')}
              aria-label={t('tab.close')}
              onClick={() => {
                act.closeShell(key, shell.id);
              }}
            >
              ×
            </button>
          </span>
        ))}
        {instance.place !== undefined && (
          <button
            type="button"
            className="tab tab-new"
            title={t('tab.new-shell')}
            aria-label={t('tab.new-shell')}
            onClick={() => {
              act.openShell(key);
            }}
          >
            +
          </button>
        )}
        <span className="tab-actions">
          {running ? (
            <ConfirmButton
              label={t('session.stop')}
              confirm={t('session.stop-confirm')}
              onConfirm={() => {
                act.stopSession(key);
              }}
            />
          ) : (
            <button
              type="button"
              className="action"
              onClick={() => {
                act.resume(key);
              }}
            >
              {t('session.resume')}
            </button>
          )}
          {instance.status !== 'sleeping' && (
            <button
              type="button"
              className="action"
              disabled={running}
              title={busy}
              onClick={() => {
                act.lifecycle(key, 'sleep');
              }}
            >
              {t('action.sleep')}
            </button>
          )}
          <button
            type="button"
            className="action"
            disabled={running}
            title={busy}
            onClick={() => {
              act.lifecycle(key, 'archive');
            }}
          >
            {t('action.archive')}
          </button>
          <ConfirmButton
            label={t('action.forget')}
            confirm={t('action.forget-confirm')}
            disabled={running}
            {...(busy !== undefined ? { title: busy } : {})}
            onConfirm={() => {
              act.lifecycle(key, 'forget');
            }}
          />
        </span>
      </div>
      {shown ? (
        <div className="terminal-body">
          {!shown.running && <p className="muted terminal-note">{t('shell.ended')}</p>}
          <Previous text={shown.previous} t={t} />
          <TerminalPane id={shown.terminalId} views={views} api={api} wsl={shellWsl} t={t} />
        </div>
      ) : session ? (
        <div className={pinned ? 'terminal-body split' : 'terminal-body'}>
          <div className="terminal-column">
            {!session.running && <p className="muted terminal-note">{t('session.ended')}</p>}
            {session.running && !session.ready && (
              <p className="muted terminal-note">{t('session.waiting')}</p>
            )}
            <TerminalPane id={session.terminalId} views={views} api={api} wsl={sessionWsl} t={t} />
          </div>
          {pinned && (
            <div className="terminal-column">
              <Previous text={pinned.previous} t={t} />
              <TerminalPane id={pinned.terminalId} views={views} api={api} wsl={shellWsl} t={t} />
            </div>
          )}
        </div>
      ) : (
        <p className="empty">{t('session.closed')}</p>
      )}
    </section>
  );
}

/** What a reopened shell showed before the restart: its new console starts on a clear screen. */
function Previous({ text, t }: { readonly text: string | undefined; readonly t: Translate }) {
  if (text === undefined) return null;
  return (
    <details className="previous" open>
      <summary>{t('shell.previous')}</summary>
      <pre>
        <Data>{text}</Data>
      </pre>
    </details>
  );
}

export function LaunchPanel({
  launch,
  views,
  api,
  t,
  onDismiss,
}: {
  readonly launch: LaunchView;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  readonly t: Translate;
  readonly onDismiss: () => void;
}) {
  return (
    <section className="terminals">
      <div className="tabs">
        <span className="tab selected">
          {launch.label !== ''
            ? t('launch.starting', { label: launch.label })
            : t('launch.starting-plain')}
        </span>
        {!launch.running && (
          <span className="tab-actions">
            <button type="button" className="action" onClick={onDismiss}>
              {t('launch.dismiss')}
            </button>
          </span>
        )}
      </div>
      <div className="terminal-body">
        {!launch.running && <p className="muted terminal-note">{t('launch.stopped')}</p>}
        <TerminalPane id={launch.terminalId} views={views} api={api} wsl={false} t={t} />
      </div>
    </section>
  );
}

export function LaunchList({
  launches,
  selected,
  t,
  onSelect,
}: {
  readonly launches: readonly LaunchView[];
  readonly selected: string | undefined;
  readonly t: Translate;
  readonly onSelect: (instanceId: string) => void;
}) {
  if (launches.length === 0) return null;
  return (
    <ul className="launches">
      {launches.map((launch) => (
        <li key={launch.instanceId}>
          <button
            type="button"
            className={launch.instanceId === selected ? 'row selected' : 'row'}
            onClick={() => {
              onSelect(launch.instanceId);
            }}
          >
            {launch.running ? '◌ ' : '✕ '}
            {launch.label !== ''
              ? t('launch.starting', { label: launch.label })
              : t('launch.starting-plain')}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LaunchForm({
  projects,
  tickets,
  initial,
  t,
  onStart,
  onCancel,
}: {
  readonly projects: readonly ProjectView[];
  readonly tickets: readonly TicketView[];
  readonly initial: LaunchChoice;
  readonly t: Translate;
  readonly onStart: (choice: LaunchChoice) => void;
  readonly onCancel: () => void;
}) {
  const [project, setProject] = useState(initial.project ?? '');
  const [ticket, setTicket] = useState(initial.ticket ?? '');
  const [prompt, setPrompt] = useState(initial.prompt ?? '');
  const open = tickets.filter(
    (tk) => tk.state === 'open' && (project === '' || tk.projectKeys.includes(project)),
  );
  return (
    <div className="overlay" role="presentation">
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('launch.heading')}
        onSubmit={(event) => {
          event.preventDefault();
          onStart({
            ...(project !== '' ? { project } : {}),
            ...(ticket !== '' ? { ticket } : {}),
            ...(prompt.trim() !== '' ? { prompt } : {}),
          });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h2>{t('launch.heading')}</h2>
        <label>
          {t('launch.project')}
          <select
            value={project}
            onChange={(event) => {
              setProject(event.target.value);
              setTicket('');
            }}
          >
            <option value="">{t('launch.none')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.key}>
                {p.key} — {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('launch.ticket')}
          <select
            value={ticket}
            onChange={(event) => {
              setTicket(event.target.value);
            }}
          >
            <option value="">{t('launch.none')}</option>
            {open.map((tk) => (
              <option key={tk.id} value={tk.id}>
                {tk.id} — {tk.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('launch.prompt')}
          <textarea
            rows={4}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
            }}
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="action" onClick={onCancel}>
            {t('launch.cancel')}
          </button>
          <button type="submit" className="action primary">
            {t('launch.start')}
          </button>
        </div>
      </form>
    </div>
  );
}
