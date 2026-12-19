// What the window displays, as pure components: given the overview and a
// translator they render the same text every time, so tests read that text.

import { instancePane } from '@dranops/core';
import { useState, type ReactNode } from 'react';

import type {
  InstanceView,
  Message,
  NoteView,
  Overview,
  QuotaView,
  TicketView,
} from '../shared/contract.js';
import {
  formatAge,
  formatCost,
  formatDuration,
  GROUP_KEY,
  grouped,
  instanceLabel,
  reasonText,
  STATUS_GLYPH,
  STATUS_KEY,
} from '../shared/format.js';
import type { Translate } from '../shared/i18n.js';
import { PANE_DRAG_TYPE } from './layout-view.js';

/** Text that comes from the user's data, not from the translation files. */
export function Data({ children }: { readonly children: ReactNode }) {
  return <span data-data="">{children}</span>;
}

/** The notes written on a ticket or an instance, newest first; nothing without one. */
export function NoteList({
  notes,
  t,
}: {
  readonly notes: readonly NoteView[];
  readonly t: Translate;
}) {
  if (notes.length === 0) return null;
  return (
    <>
      <h3>{t('notes.title')}</h3>
      <ul className="note-list">
        {notes.map((n) => (
          <li key={n.id}>
            {t(n.author === 'agent' ? 'notes.agent' : 'notes.user')} <Data>{n.text}</Data>
          </li>
        ))}
      </ul>
    </>
  );
}

export function MessageText({ message, t }: { readonly message: Message; readonly t: Translate }) {
  return <>{t(message.key, message.params)}</>;
}

export function StatusBadge({
  instance,
  t,
}: {
  readonly instance: InstanceView;
  readonly t: Translate;
}) {
  return (
    <span className={`status status-${instance.status.replace(':', '-')}`}>
      <span className="glyph" aria-hidden="true">
        <Data>{STATUS_GLYPH[instance.status]}</Data>
      </span>{' '}
      {t(STATUS_KEY[instance.status])}
    </span>
  );
}

export function InstanceRow({
  instance,
  now,
  selected,
  t,
  onSelect,
}: {
  readonly instance: InstanceView;
  readonly now: string;
  readonly selected: boolean;
  readonly t: Translate;
  readonly onSelect: (key: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={selected ? 'row selected' : 'row'}
        data-key={instance.key}
        aria-current={selected ? 'true' : undefined}
        // Dropped on an edge of a pane, it shows this instance's session there.
        draggable={instance.instanceId !== undefined}
        onDragStart={(event) => {
          if (instance.instanceId === undefined) return;
          event.dataTransfer.setData(PANE_DRAG_TYPE, instancePane(instance.instanceId));
          event.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => {
          onSelect(instance.key);
        }}
      >
        <StatusBadge instance={instance} t={t} />
        <span className="label">
          <Data>{instanceLabel(instance, t)}</Data>
          {instance.ticketId !== undefined && instance.title !== undefined && (
            <span className="muted">
              {' '}
              <Data>{instance.title}</Data>
            </span>
          )}
          {instance.role !== undefined && (
            <>
              {' '}
              <span className="tag">{t(`role.${instance.role}`)}</span>
            </>
          )}
          {/* A master needs the user when a child does: its row names them. */}
          {instance.feature?.status === 'needs-you' && (
            <>
              {' '}
              <span className="tag needs-you">
                <Data>
                  {t('master.row-needs-you', {
                    children: instance.feature.children
                      .filter((c) => c.standing === 'needs-you')
                      .map((c) => c.ticketId ?? c.key.slice(0, 8))
                      .join(', '),
                  })}
                </Data>
              </span>
            </>
          )}
          {/* One of Dranops' instances with no project: a free session. */}
          {instance.instanceId !== undefined &&
            instance.projectKey === undefined &&
            instance.role === undefined && (
              <>
                {' '}
                <span className="tag">{t('instances.free')}</span>
              </>
            )}
        </span>
        {instance.since !== undefined && (
          <span className="age">{formatAge(instance.since, now, t)}</span>
        )}
      </button>
    </li>
  );
}

export function InstanceList({
  overview,
  selected,
  t,
  onSelect,
}: {
  readonly overview: Overview;
  readonly selected: string | undefined;
  readonly t: Translate;
  readonly onSelect: (key: string) => void;
}) {
  if (overview.instances.length === 0) {
    return <p className="empty">{t('instances.empty')}</p>;
  }
  const row = (instance: InstanceView) => (
    <InstanceRow
      key={instance.key}
      instance={instance}
      now={overview.now}
      selected={instance.key === selected}
      t={t}
      onSelect={onSelect}
    />
  );
  // Ended sessions started outside Dranops are kept to be adopted, folded on one line.
  const endedOutside = (i: InstanceView) => i.instanceId === undefined && i.status === 'ended';
  const folded = overview.instances.filter(endedOutside);
  const listed = overview.instances.filter((i) => !endedOutside(i));
  // Support has a track of its own, apart from development: the one needing the user first.
  const support = listed.filter((i) => i.role === 'support');
  const development = listed.filter((i) => i.role !== 'support');
  return (
    <>
      {grouped(development).map(({ group, instances }) => (
        <section key={group} className={`group group-${group}`} aria-label={t(GROUP_KEY[group])}>
          <h3>
            {t(GROUP_KEY[group])} <Data>({instances.length})</Data>
          </h3>
          <ul>{instances.map(row)}</ul>
        </section>
      ))}
      {support.length > 0 && (
        <section className="track track-support" aria-label={t('support.track')}>
          <h3>
            {t('support.track')} <Data>({support.length})</Data>
          </h3>
          <ul>{grouped(support).flatMap(({ instances }) => instances.map(row))}</ul>
        </section>
      )}
      {folded.length > 0 && (
        <details className="group group-outside" open={folded.some((i) => i.key === selected)}>
          <summary>
            {folded.length === 1
              ? t('instances.outside-ended-one')
              : t('instances.outside-ended-many', { count: folded.length })}
          </summary>
          <ul>{folded.map(row)}</ul>
        </details>
      )}
    </>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Adopting a session started outside Dranops: on one of its project's open tickets, or none. */
function AdoptForm({
  instance,
  tickets,
  t,
  onAdopt,
}: {
  readonly instance: InstanceView;
  readonly tickets: readonly TicketView[];
  readonly t: Translate;
  readonly onAdopt: (key: string, ticketId: string | undefined) => void;
}) {
  const [ticket, setTicket] = useState('');
  const project = instance.projectKey;
  const open =
    project === undefined
      ? []
      : tickets.filter((k) => k.state === 'open' && k.projectKeys.includes(project));
  return (
    <div className="adopt">
      <p className="muted">{t('detail.adopt-hint')}</p>
      {open.length > 0 && (
        <label>
          {t('detail.adopt-ticket')}{' '}
          <select
            value={ticket}
            onChange={(event) => {
              setTicket(event.target.value);
            }}
          >
            <option value="">{t('detail.adopt-no-ticket')}</option>
            {open.map((k) => (
              <option key={k.id} value={k.id}>
                {k.id} {k.title}
              </option>
            ))}
          </select>
        </label>
      )}{' '}
      <button
        type="button"
        className="action"
        onClick={() => {
          onAdopt(instance.key, ticket === '' ? undefined : ticket);
        }}
      >
        {t('detail.adopt')}
      </button>
    </div>
  );
}

export function InstanceDetail({
  instance,
  now,
  t,
  onOpenTerminal,
  tickets = [],
  onAdopt,
  onFocus,
  sessionInApp = false,
  notes = [],
}: {
  /** The notes written on it. */
  readonly notes?: readonly NoteView[];
  readonly instance: InstanceView | undefined;
  readonly now: string;
  readonly t: Translate;
  readonly onOpenTerminal: (key: string) => void;
  /** The tickets a session started outside Dranops may be adopted on. */
  readonly tickets?: readonly TicketView[];
  readonly onAdopt?: (key: string, ticketId: string | undefined) => void;
  readonly onFocus?: (key: string) => void;
  /** The session runs in a terminal of the app: its window is this one. */
  readonly sessionInApp?: boolean;
}) {
  if (!instance) return <p className="empty">{t('detail.none')}</p>;
  const none = t('detail.none-value');
  const reason = reasonText(instance, t);
  return (
    <article className="detail" data-key={instance.key}>
      <h2>
        <Data>{instanceLabel(instance, t)}</Data>
      </h2>
      {instance.title !== undefined && instance.ticketId !== undefined && (
        <p className="subtitle">
          <Data>{instance.title}</Data>
        </p>
      )}
      {(instance.instanceId === undefined || instance.adopted === true) && (
        <p className="muted origin">
          {instance.instanceId === undefined ? t('detail.outside') : t('detail.adopted')}
        </p>
      )}
      <dl>
        <Field label={t('detail.status')}>
          <StatusBadge instance={instance} t={t} />
        </Field>
        <Field label={t('detail.reason')}>{reason ?? none}</Field>
        <Field label={t('detail.since')}>
          {instance.since !== undefined
            ? t('time.ago', { age: formatAge(instance.since, now, t) })
            : none}
        </Field>
        <Field label={t('detail.project')}>
          {instance.projectKey !== undefined ? <Data>{instance.projectKey}</Data> : none}
        </Field>
        <Field label={t('detail.ticket')}>
          {instance.ticketId !== undefined ? <Data>{instance.ticketId}</Data> : none}
        </Field>
        <Field label={t('detail.branch')}>
          {instance.branch !== undefined ? <Data>{instance.branch}</Data> : none}
        </Field>
        <Field label={t('detail.environment')}>
          <Data>{instance.environment}</Data>
        </Field>
        {instance.ports !== undefined && instance.ports.length > 0 && (
          <Field label={t('detail.ports')}>
            <Data>{instance.ports.join(', ')}</Data>
          </Field>
        )}
        <Field label={t('detail.folder')}>
          {instance.cwd !== undefined ? <Data>{instance.cwd}</Data> : none}
        </Field>
        <Field label={t('detail.cost')}>
          {instance.costUsd !== undefined ? formatCost(instance.costUsd, t) : none}
        </Field>
        <Field label={t('detail.context')}>
          {instance.contextPercent !== undefined
            ? t('figure.percent', { value: Math.round(instance.contextPercent) })
            : none}
        </Field>
        <Field label={t('detail.session')}>
          <Data>{instance.sessionId.slice(0, 8)}</Data>
        </Field>
      </dl>
      <h3>{t('detail.last-answer')}</h3>
      {instance.lastAnswer !== undefined ? (
        <blockquote className="answer">
          <Data>{instance.lastAnswer}</Data>
        </blockquote>
      ) : (
        <p className="empty">{t('detail.no-answer')}</p>
      )}
      {instance.instanceId !== undefined && (
        <button
          type="button"
          className="action"
          onClick={() => {
            onOpenTerminal(instance.key);
          }}
        >
          {t('detail.open-terminal')}
        </button>
      )}
      {instance.instanceId === undefined && onAdopt !== undefined && (
        <AdoptForm instance={instance} tickets={tickets} t={t} onAdopt={onAdopt} />
      )}
      {instance.focusable === true && !sessionInApp && onFocus !== undefined && (
        <button
          type="button"
          className="action"
          onClick={() => {
            onFocus(instance.key);
          }}
        >
          {t('detail.focus')}
        </button>
      )}
      <NoteList notes={notes} t={t} />
    </article>
  );
}

const QUOTA_KEY = { 'five-hour': 'quota.five-hour', 'seven-day': 'quota.seven-day' } as const;

export function QuotaLine({
  quota,
  now,
  t,
}: {
  readonly quota: QuotaView;
  readonly now: string;
  readonly t: Translate;
}) {
  const parts: string[] = [];
  if (quota.expired || quota.used === undefined) {
    parts.push(t('quota.expired'));
  } else {
    parts.push(t('quota.used', { used: Math.round(quota.used) }));
    if (quota.resetsAt !== undefined) {
      const duration = formatDuration(Date.parse(quota.resetsAt) - Date.parse(now), t);
      parts.push(t('quota.resets', { duration }));
    }
  }
  return (
    <li className="quota">
      <strong>{t(QUOTA_KEY[quota.window])}</strong> {parts.join(', ')}{' '}
      <span className="muted">({t('quota.read', { age: formatAge(quota.at, now, t) })})</span>
    </li>
  );
}

export function Quotas({
  overview,
  t,
  probing = false,
  onProbe,
}: {
  readonly overview: Overview;
  readonly t: Translate;
  /** Set while the probe runs. */
  readonly probing?: boolean;
  /** Reads the quotas now, with one short run of the agent CLI. */
  readonly onProbe?: () => void;
}) {
  const costs = overview.costs;
  // One group that wraps as a whole: the header stays as short as it can.
  return (
    <div className="usage">
      {overview.quotas.length === 0 ? (
        <p className="muted">{t('quota.none')}</p>
      ) : (
        <ul className="quotas" aria-label={t('quota.heading')}>
          {overview.quotas.map((q) => (
            <QuotaLine key={q.window} quota={q} now={overview.now} t={t} />
          ))}
        </ul>
      )}
      {onProbe && (
        <button
          type="button"
          className="link"
          disabled={probing}
          title={t('quota.probe-why')}
          onClick={onProbe}
        >
          {probing ? t('quota.probing') : t('quota.probe')}
        </button>
      )}
      {costs !== undefined && (
        <span className="costs">
          {t('cost.days', {
            today: formatCost(costs.today, t),
            yesterday: formatCost(costs.yesterday, t),
            week: formatCost(costs.week, t),
          })}
        </span>
      )}
    </div>
  );
}
