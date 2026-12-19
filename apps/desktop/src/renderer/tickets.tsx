// The ticket list and a ticket's detail. The list is filtered in the window
// with the core's rules, so the count of hidden tickets is the command line's.

import { useState } from 'react';

import {
  ALL_PROJECTS_SCOPE,
  DEFAULT_TICKET_FILTER,
  filterTickets,
  isStaleList,
  parseTicketFilter,
  type FilterableTicket,
} from '@dranops/core';

import type {
  NoteView,
  Overview,
  TicketDetail,
  TicketSyncView,
  TicketView,
} from '../shared/contract.js';
import { formatAge, formatCost } from '../shared/format.js';
import type { MessageKey, Translate } from '../shared/i18n.js';
import { Data, NoteList } from './views.js';

const SOURCE_KEYS: Readonly<Record<TicketView['source'], MessageKey>> = {
  local: 'ticket.source-local',
  github: 'ticket.source-github',
  linear: 'ticket.source-linear',
  asana: 'ticket.source-asana',
};

const filterable = (ticket: TicketView): FilterableTicket & { view: TicketView } => ({
  ref: { source: ticket.source, id: ticket.id },
  title: ticket.title,
  state: ticket.state,
  labels: ticket.labels,
  assignees: ticket.assignees,
  ...(ticket.milestone !== undefined ? { milestone: ticket.milestone } : {}),
  view: ticket,
});

/** The tickets of a list after its filter, and how many it hides; all of them when asked. */
export function visibleTickets(
  tickets: readonly TicketView[],
  text: string,
  options: { readonly login?: string; readonly all?: boolean } = {},
): { readonly shown: TicketView[]; readonly hidden: number; readonly error?: string } {
  if (options.all === true) return { shown: [...tickets], hidden: 0 };
  const rules = parseTicketFilter(text);
  if (!rules.ok) return { shown: [...tickets], hidden: 0, error: rules.error };
  const result = filterTickets(tickets.map(filterable), rules.value, options.login);
  return { shown: result.shown.map((t) => t.view), hidden: result.hidden };
}

/** The GitHub lines that concern a list: one project's, or every linked one. */
export function syncsInScope(
  syncs: readonly TicketSyncView[],
  project: string | undefined,
): TicketSyncView[] {
  return syncs.filter((s) => project === undefined || s.projectKey === project);
}

function SyncLine({
  sync,
  now,
  t,
}: {
  readonly sync: TicketSyncView;
  readonly now: string;
  readonly t: Translate;
}) {
  const stale = isStaleList(sync.syncedAt, now);
  return (
    <li className={stale ? 'sync stale' : 'sync'}>
      <Data>{sync.projectKey}</Data>{' '}
      <span className="muted">
        (
        {sync.source === undefined ? (
          <Data>{sync.repo}</Data>
        ) : (
          t(`setup.tracker.${sync.source}`, { scope: sync.repo })
        )}
        )
      </span>{' '}
      {sync.syncedAt === undefined
        ? t('tickets.never-synced')
        : t('tickets.synced', { age: formatAge(sync.syncedAt, now, t) })}
      {sync.failure && (
        <span className="sync-failure">
          {' '}
          {t('tickets.sync-failed', { age: formatAge(sync.failure.at, now, t) })}{' '}
          <Data>{sync.failure.reason}</Data>
        </span>
      )}
    </li>
  );
}

export function TicketPanel({
  overview,
  project,
  selected,
  t,
  onSelect,
  onStart,
  onFilter,
  onSync,
}: {
  readonly overview: Overview;
  readonly project: string | undefined;
  readonly selected: string | undefined;
  readonly t: Translate;
  readonly onSelect: (id: string) => void;
  readonly onStart: (id: string) => void;
  readonly onFilter: (scope: string, text: string) => void;
  /** Resolves once the sync is over. */
  readonly onSync: (projectKey: string | undefined) => Promise<void>;
}) {
  const scope = project ?? ALL_PROJECTS_SCOPE;
  const remembered = overview.ticketFilters[scope] ?? DEFAULT_TICKET_FILTER;
  const [draft, setDraft] = useState(remembered);
  const [all, setAll] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const inScope = overview.tickets.filter(
    (ticket) => project === undefined || ticket.projectKeys.includes(project),
  );
  const syncs = syncsInScope(overview.ticketSyncs, project);
  const login = syncs.map((s) => s.login).find((l) => l !== undefined);
  const { shown, hidden, error } = visibleTickets(inScope, remembered, {
    ...(login !== undefined ? { login } : {}),
    all,
  });
  const draftError = parseTicketFilter(draft).ok ? undefined : parseTicketFilter(draft);
  const detachedOpen = inScope.filter((x) => x.detached === true && x.state === 'open');

  return (
    <div className="ticket-panel">
      <div className="ticket-heading">
        <h2>{t('tickets.heading')}</h2>
        {syncs.length > 0 && (
          <button
            type="button"
            className="link"
            disabled={syncing}
            onClick={() => {
              setSyncing(true);
              void onSync(project).finally(() => {
                setSyncing(false);
              });
            }}
          >
            {syncing ? t('tickets.syncing') : t('tickets.sync')}
          </button>
        )}
      </div>
      {syncs.length > 0 && (
        <ul className="syncs">
          {syncs.map((sync) => (
            <SyncLine key={sync.projectKey} sync={sync} now={overview.now} t={t} />
          ))}
        </ul>
      )}
      <form
        className="ticket-filter"
        onSubmit={(event) => {
          event.preventDefault();
          if (draftError === undefined) onFilter(scope, draft.trim());
        }}
      >
        <input
          type="search"
          aria-label={t('tickets.filter')}
          placeholder={t('tickets.filter')}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
      </form>
      {draftError && !draftError.ok && (
        <p className="filter-error">
          {t('tickets.filter-invalid')} <Data>{draftError.error}</Data>
        </p>
      )}
      {error !== undefined && (
        <p className="filter-error">
          {t('tickets.filter-invalid')} <Data>{error}</Data>
        </p>
      )}
      {shown.length === 0 ? (
        <p className="empty">{t('tickets.empty')}</p>
      ) : (
        <ul className="tickets">
          {shown.map((ticket) => (
            <li
              key={ticket.id}
              className={`ticket ticket-${ticket.state}${ticket.id === selected ? ' selected' : ''}`}
            >
              <button
                type="button"
                className="ticket-row"
                onClick={() => {
                  onSelect(ticket.id);
                }}
              >
                <span className="ticket-id">
                  <Data>{ticket.id}</Data>
                </span>{' '}
                <span className="ticket-title">
                  <Data>{ticket.title}</Data>
                </span>
                {ticket.detached === true && (
                  <span className="label detached"> {t('ticket.detached')}</span>
                )}
                {ticket.state === 'closed' && (
                  <span className="muted"> ({t('ticket.closed')})</span>
                )}
                {ticket.stage !== undefined && (
                  <span className="stage"> {t(`ticket-stage.${ticket.stage}` as MessageKey)}</span>
                )}
                {ticket.costUsd !== undefined && (
                  <span className="cost" title={t('cost.ticket')}>
                    {' '}
                    {formatCost(ticket.costUsd, t)}
                  </span>
                )}
                {ticket.labels.map((label) => (
                  <span key={label} className="label">
                    <Data>{label}</Data>
                  </span>
                ))}
              </button>
              {ticket.state === 'open' && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    onStart(ticket.id);
                  }}
                >
                  {t('ticket.start')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {detachedOpen.length > 0 && (
        <p className="hidden-count detached-count">
          {detachedOpen.length === 1
            ? t('tickets.detached-one', { id: detachedOpen[0]?.id ?? '' })
            : t('tickets.detached-many', { count: detachedOpen.length })}
        </p>
      )}
      {hidden > 0 && (
        <p className="hidden-count">
          {t('tickets.hidden', { count: hidden })}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setAll(true);
            }}
          >
            {t('tickets.show-all')}
          </button>
        </p>
      )}
      {all && (
        <p className="hidden-count">
          {t('tickets.showing-all')}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setAll(false);
            }}
          >
            {t('tickets.filter-again')}
          </button>
        </p>
      )}
    </div>
  );
}

function where(branch: { readonly local: boolean; readonly remote: boolean }, t: Translate) {
  if (branch.local && branch.remote) return t('ticket.branch-both');
  return branch.local ? t('ticket.branch-local') : t('ticket.branch-remote');
}

const PULL_STATE = {
  open: 'ticket.pull-open',
  closed: 'ticket.pull-closed',
  merged: 'ticket.pull-merged',
} as const;

export function TicketDetailView({
  ticket,
  detail,
  error,
  t,
  canStart,
  onStart,
  onSelectInstance,
  notes = [],
}: {
  /** The notes written on it. */
  readonly notes?: readonly NoteView[];
  readonly ticket: TicketView;
  /** Undefined while it is read. */
  readonly detail: TicketDetail | undefined;
  readonly error: string | undefined;
  readonly t: Translate;
  readonly canStart: boolean;
  readonly onStart: (id: string) => void;
  readonly onSelectInstance: (key: string) => void;
}) {
  return (
    <article className="detail ticket-detail" data-ticket={ticket.id}>
      <h2>
        <Data>{ticket.id}</Data> <Data>{ticket.title}</Data>
      </h2>
      <dl>
        <dt>{t('ticket.state')}</dt>
        <dd>{t(ticket.state === 'open' ? 'ticket.open' : 'ticket.closed')}</dd>
        <dt>{t('ticket.source')}</dt>
        <dd>
          {t(SOURCE_KEYS[ticket.source])}
          {ticket.url !== undefined && (
            <>
              {' '}
              <span className="muted">
                <Data>{ticket.url}</Data>
              </span>
            </>
          )}
          {ticket.detached === true && <> {t('ticket.detached-note')}</>}
        </dd>
        <dt>{t('detail.project')}</dt>
        <dd>
          <Data>{ticket.projectKeys.join(', ')}</Data>
        </dd>
        {ticket.labels.length > 0 && (
          <>
            <dt>{t('ticket.labels')}</dt>
            <dd>
              <Data>{ticket.labels.join(', ')}</Data>
            </dd>
          </>
        )}
        {ticket.assignees.length > 0 && (
          <>
            <dt>{t('ticket.assignees')}</dt>
            <dd>
              <Data>{ticket.assignees.join(', ')}</Data>
            </dd>
          </>
        )}
        {ticket.milestone !== undefined && (
          <>
            <dt>{t('ticket.cycle')}</dt>
            <dd>
              <Data>{ticket.milestone}</Data>
            </dd>
          </>
        )}
      </dl>
      {canStart && ticket.state === 'open' && (
        <button
          type="button"
          className="action primary"
          onClick={() => {
            onStart(ticket.id);
          }}
        >
          {t('ticket.start')}
        </button>
      )}
      {error !== undefined ? (
        <p className="error">
          {t('ticket.links-failed')} <Data>{error}</Data>
        </p>
      ) : detail === undefined ? (
        <p className="muted">{t('ticket.reading')}</p>
      ) : (
        <>
          <h3>{t('ticket.branches')}</h3>
          {detail.branches.length === 0 ? (
            <p className="empty">{t('ticket.no-branch')}</p>
          ) : (
            <ul className="branches">
              {detail.branches.map((b) => (
                <li key={`${b.project} ${b.name}`}>
                  <Data>{b.project}</Data> <Data>{b.name}</Data>{' '}
                  <span className="muted">({where(b, t)})</span>
                </li>
              ))}
            </ul>
          )}
          <h3>{t('ticket.pulls')}</h3>
          {detail.pullRequests.length === 0 ? (
            <p className="empty">{t('ticket.no-pull')}</p>
          ) : (
            <ul className="pulls">
              {detail.pullRequests.map((p) => (
                <li key={`${p.project} ${String(p.number)}`}>
                  <Data>{`#${String(p.number)}`}</Data> <Data>{p.title}</Data>{' '}
                  <span className="muted">
                    ({t(PULL_STATE[p.state])}
                    {p.draft && <>, {t('ticket.pull-draft')}</>}
                    {!p.branchKnown && <>, {t('ticket.pull-no-branch')}</>})
                  </span>
                </li>
              ))}
            </ul>
          )}
          {detail.instances.length > 0 && (
            <>
              <h3>{t('instances.heading')}</h3>
              <ul className="ticket-instances">
                {detail.instances.map((i) => {
                  const folder = i.folders[0];
                  return (
                    <li key={i.id}>
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          onSelectInstance(i.id);
                        }}
                      >
                        <Data>{i.id.slice(0, 8)}</Data>
                      </button>{' '}
                      <Data>{i.state}</Data>
                      {folder?.branch !== undefined && (
                        <>
                          {' '}
                          <Data>{folder.branch}</Data>
                        </>
                      )}
                      {folder?.worktree === true && (
                        <span className="muted"> ({t('ticket.in-worktree')})</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {detail.unreadable.map((key) => (
            <p key={key} className="muted">
              {t('ticket.unreadable', { project: key })}
            </p>
          ))}
          {detail.stopped.map((s) => (
            <p key={s.project} className="muted">
              {t('ticket.distro-stopped', { project: s.project, distro: s.distro })}
            </p>
          ))}
        </>
      )}
      <NoteList notes={notes} t={t} />
    </article>
  );
}
