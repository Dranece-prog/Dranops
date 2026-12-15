// A master in the window: its feature, the child that needs the user first, and
// the tickets nobody works on yet. Selecting a child opens it, its gate with it.

import { useState } from 'react';

import type {
  FeatureChildView,
  InstanceView,
  LaunchChoice,
  TicketView,
} from '../shared/contract.js';
import type { MessageKey, Translate } from '../shared/i18n.js';
import { formatCost } from '../shared/format.js';
import { Data } from './views.js';

const FEATURE_STATUS: Readonly<Record<string, MessageKey>> = {
  'needs-you': 'master.status-needs-you',
  working: 'master.status-working',
  idle: 'master.status-idle',
  done: 'master.status-done',
};

const STANDING: Readonly<Record<string, MessageKey>> = {
  working: 'master.child-working',
  idle: 'master.child-idle',
  done: 'master.child-done',
  archived: 'master.child-archived',
};

const WHY: Readonly<Record<string, MessageKey>> = {
  permission: 'master.why-permission',
  question: 'master.why-question',
  interrupted: 'master.why-interrupted',
  blocked: 'master.why-blocked',
  gate: 'master.why-gate',
  stopped: 'master.why-stopped',
  paused: 'master.why-paused',
};

/** One line for a child: where it stands, and why it needs the user when it does. */
export function childLine(child: FeatureChildView, t: Translate): string {
  const name = child.ticketId ?? child.key.slice(0, 8);
  if (child.standing === 'needs-you') {
    const why = WHY[child.why ?? ''];
    const reason = why !== undefined ? t(why, { step: child.step ?? '' }) : '';
    return t('master.child-needs-you', { child: name, why: reason });
  }
  const key = STANDING[child.standing] ?? 'master.child-idle';
  return t(key, { child: name });
}

export function FeaturePanel({
  instance,
  t,
  onSelect,
}: {
  readonly instance: InstanceView;
  readonly t: Translate;
  readonly onSelect: (key: string) => void;
}) {
  const feature = instance.feature;
  if (feature === undefined) return null;
  const first = (c: FeatureChildView) => (c.standing === 'needs-you' ? 0 : 1);
  const children = [...feature.children].sort((a, b) => first(a) - first(b));
  const covered = new Set(feature.children.map((c) => c.ticketId));
  const alone = feature.tickets.filter((id) => !covered.has(id));
  const status = FEATURE_STATUS[feature.status];
  return (
    <section className="feature" aria-label={t('master.heading')}>
      <h3>
        {t('master.heading')} <Data>{feature.name}</Data>
        {status !== undefined && (
          <>
            {' '}
            <span className={`tag ${feature.status}`}>{t(status)}</span>
          </>
        )}
      </h3>
      {feature.costUsd !== undefined && (
        <p className="muted">{t('cost.so-far', { cost: formatCost(feature.costUsd, t) })}</p>
      )}
      {children.length === 0 ? (
        <p className="empty">{t('master.no-children')}</p>
      ) : (
        <ul>
          {children.map((child) => (
            <li key={child.key}>
              <button
                type="button"
                className={child.standing === 'needs-you' ? 'row attention' : 'row'}
                onClick={() => {
                  onSelect(child.key);
                }}
              >
                <Data>{childLine(child, t)}</Data>
              </button>
            </li>
          ))}
        </ul>
      )}
      {alone.length > 0 && (
        <p className="muted">
          <Data>{t('master.no-child', { tickets: alone.join(', ') })}</Data>
        </p>
      )}
    </section>
  );
}

/** A master's start, once it has a name and at least one ticket. */
export function masterChoice(name: string, tickets: readonly string[]): LaunchChoice | undefined {
  const feature = name.trim();
  if (feature === '' || tickets.length === 0) return undefined;
  return { role: 'master', feature, tickets: [...tickets] };
}

export function MasterDialog({
  tickets,
  t,
  onStart,
  onCancel,
}: {
  readonly tickets: readonly TicketView[];
  readonly t: Translate;
  readonly onStart: (choice: LaunchChoice) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const choice = masterChoice(name, chosen);
  return (
    <div className="overlay" role="presentation">
      <div className="dialog" role="dialog" aria-modal="true" aria-label={t('master.new')}>
        <h2>{t('master.new')}</h2>
        <p className="muted">{t('master.explain')}</p>
        <label>
          {t('master.name')}{' '}
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <fieldset>
          <legend>{t('master.tickets')}</legend>
          {tickets.map((ticket) => (
            <label key={ticket.id} className="toggle">
              <input
                type="checkbox"
                checked={chosen.includes(ticket.id)}
                onChange={(event) => {
                  setChosen(
                    event.target.checked
                      ? [...chosen, ticket.id]
                      : chosen.filter((id) => id !== ticket.id),
                  );
                }}
              />{' '}
              <Data>{ticket.id}</Data>{' '}
              <span className="muted">
                <Data>{ticket.title}</Data>
              </span>
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          className="action primary"
          disabled={choice === undefined}
          onClick={() => {
            if (choice !== undefined) onStart(choice);
          }}
        >
          {t('master.start')}
        </button>{' '}
        <button type="button" className="action" onClick={onCancel}>
          {t('master.cancel')}
        </button>
      </div>
    </div>
  );
}
