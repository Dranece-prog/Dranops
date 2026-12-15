// The terminals of the selected instance: its session, its shells, and the
// actions that start, stop or put it aside; and the terminal of a launch.

import { useState } from 'react';

import type {
  DesktopApi,
  InstanceTerminals,
  InstanceView,
  LaunchView,
  LifecycleAction,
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
  /** Opens the launch terminals of the instance's project. */
  launchTerminals(key: string): void;
  /** Edits the launch terminals of a project. */
  editLaunchTerminals(projectKey: string): void;
  closeShell(key: string, shellId: string): void;
  show(key: string, tab: string): void;
  pin(key: string, shellId: string | undefined): void;
  /** Sends text selected in a support session's SSH terminal to the session. */
  /** No server: the selection comes from a local terminal of the session. */
  sendSelection(key: string, server: string | undefined, text: string): void;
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
  launchSet,
}: {
  readonly instance: InstanceView;
  readonly terminals: InstanceTerminals | undefined;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  readonly t: Translate;
  readonly act: TerminalActions;
  /** The instance's project has launch terminals. */
  readonly launchSet?: boolean;
}) {
  const shellWsl = instance.place?.environment.startsWith('wsl:') === true;
  const sessionWsl = instance.environment.startsWith('wsl:');
  const key = instance.key;
  const session = terminals?.session;
  const shells = terminals?.shells ?? [];
  const active = terminals?.active ?? 'session';
  const pinned = shells.find((s) => s.id === terminals?.pinned);
  const shown = shells.find((s) => s.id === active);
  /** A support session's terminals, its servers' and its local ones, send what the user selects. */
  const sendsSelection = (ssh: string | undefined) =>
    instance.role === 'support'
      ? {
          onSendSelection: (text: string) => {
            act.sendSelection(key, ssh, text);
          },
        }
      : {};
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
              <Data>{shell.name ?? folderName(shell.cwd)}</Data>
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
        {instance.place !== undefined && instance.projectKey !== undefined && (
          <>
            {launchSet && (
              <button
                type="button"
                className="tab tab-new"
                title={t('launch-set.start')}
                aria-label={t('launch-set.start')}
                onClick={() => {
                  act.launchTerminals(key);
                }}
              >
                ▶
              </button>
            )}
            <button
              type="button"
              className="tab tab-new"
              title={t('launch-set.edit')}
              aria-label={t('launch-set.edit')}
              onClick={() => {
                if (instance.projectKey !== undefined) act.editLaunchTerminals(instance.projectKey);
              }}
            >
              ⋯
            </button>
          </>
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
          <TerminalPane
            id={shown.terminalId}
            views={views}
            api={api}
            wsl={shellWsl}
            t={t}
            {...sendsSelection(shown.ssh)}
          />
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
              <TerminalPane
                id={pinned.terminalId}
                views={views}
                api={api}
                wsl={shellWsl}
                t={t}
                {...sendsSelection(pinned.ssh)}
              />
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
  onBack,
}: {
  readonly launch: LaunchView;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  readonly t: Translate;
  readonly onDismiss: () => void;
  /** Opens the card again with the launch's choices. */
  readonly onBack: () => void;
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
            <button type="button" className="action" onClick={onBack}>
              {t('launch.back')}
            </button>{' '}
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
