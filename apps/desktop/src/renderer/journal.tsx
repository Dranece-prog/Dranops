// The journal: what was done on a day, what waits today, and the user's own
// reminders and meetings, to tick off.

import { useEffect, useState, type ReactNode } from 'react';

import type {
  JournalEntryView,
  JournalInstanceView,
  JournalView,
  Outcome,
} from '../shared/contract.js';
import { formatCost } from '../shared/format.js';
import type { Translate } from '../shared/i18n.js';
import { Data } from './views.js';

const KIND_KEY = {
  reminder: 'journal.kind.reminder',
  meeting: 'journal.kind.meeting',
} as const;

/** The day before or after, `YYYY-MM-DD`, counted in UTC so no time zone moves it. */
export function shiftDay(day: string, by: number): string {
  const time = Date.parse(`${day}T12:00:00.000Z`) + by * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

function Name({
  who,
  onOpen,
}: {
  readonly who: JournalInstanceView;
  readonly onOpen: (key: string) => void;
}) {
  const key = who.key;
  if (key === undefined) return <Data>{who.label}</Data>;
  return (
    <button
      type="button"
      className="link"
      onClick={() => {
        onOpen(key);
      }}
    >
      <Data>{who.label}</Data>
    </button>
  );
}

function Entry({
  entry,
  t,
  onTick,
}: {
  readonly entry: JournalEntryView;
  readonly t: Translate;
  readonly onTick: (id: string) => void;
}) {
  return (
    <label className={entry.done ? 'entry done' : 'entry'}>
      <input
        type="checkbox"
        checked={entry.done}
        disabled={entry.done}
        aria-label={t('journal.tick')}
        onChange={() => {
          onTick(entry.id);
        }}
      />{' '}
      <strong>{t(KIND_KEY[entry.kind])}</strong> <Data>{entry.text}</Data>
    </label>
  );
}

export function JournalDialog({
  view,
  t,
  onDay,
  onAdd,
  onTick,
  onOpen,
  onClose,
  inline = false,
  onDetach,
}: {
  /** Undefined while it is read. */
  readonly view: JournalView | undefined;
  readonly t: Translate;
  readonly onDay: (day: string) => void;
  readonly onAdd: (kind: 'reminder' | 'meeting', text: string, day: string) => Promise<Outcome>;
  readonly onTick: (id: string) => void;
  readonly onOpen: (key: string) => void;
  readonly onClose: () => void;
  /** In a window of its own: it fills the window, which the user closes. */
  readonly inline?: boolean;
  /** Given in the main window: opens it in a window of its own. */
  readonly onDetach?: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [meeting, setMeeting] = useState(false);
  // Escape closes it wherever the focus is, as after an entry is added.
  useEffect(() => {
    if (inline) return undefined;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('keydown', close);
    };
  }, [inline, onClose]);
  const frame = (content: ReactNode) =>
    inline ? (
      <div className="journal-window" aria-label={t('journal.open')}>
        {content}
      </div>
    ) : (
      <div className="overlay" role="presentation">
        <div
          className="dialog journal-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t('journal.open')}
        >
          {content}
        </div>
      </div>
    );
  if (!view) return frame(<p className="muted">…</p>);
  const waiting = view.waiting;
  return frame(
    <>
      <h2>
        {t('journal.heading', { day: view.day })}
        {onDetach && (
          <>
            {' '}
            <button
              type="button"
              className="tab-tool"
              title={t('layout.detach')}
              aria-label={t('layout.detach')}
              onClick={onDetach}
            >
              ⧉
            </button>
          </>
        )}
      </h2>
      <div className="tools">
        <button
          type="button"
          className="action"
          onClick={() => {
            onDay(shiftDay(view.day, -1));
          }}
        >
          {t('journal.previous')}
        </button>
        <button
          type="button"
          className="action"
          disabled={view.day === view.today}
          onClick={() => {
            onDay(view.today);
          }}
        >
          {t('journal.today')}
        </button>
        <button
          type="button"
          className="action"
          disabled={view.day >= view.today}
          onClick={() => {
            onDay(shiftDay(view.day, 1));
          }}
        >
          {t('journal.next')}
        </button>
      </div>

      <h3>{t('journal.done')}</h3>
      {view.done.length === 0 ? (
        <p className="muted">{t('journal.nothing')}</p>
      ) : (
        <ul>
          {view.done.map((w) => (
            <li key={w.key ?? w.label}>
              <Name who={w} onOpen={onOpen} />{' '}
              {[
                ...w.reports.map((r) =>
                  t('journal.reported', { step: r.step, outcome: r.outcome }),
                ),
                ...w.gates.map((g) => t('journal.gate', { step: g.step, decision: g.decision })),
                ...w.notes.map((n) => t('journal.note', { text: n })),
                ...(w.costUsd !== undefined ? [formatCost(w.costUsd, t)] : []),
              ].join(' · ')}
            </li>
          ))}
        </ul>
      )}

      {waiting && (
        <>
          <h3>{t('journal.waiting')}</h3>
          <ul>
            {waiting.proposals > 0 && <li>{t('journal.proposals', { n: waiting.proposals })}</li>}
            {waiting.gates.map((g) => (
              <li key={`${g.label}-${g.step}`}>
                <Name who={g} onOpen={onOpen} /> {t('journal.at-gate', { step: g.step })}
              </li>
            ))}
            {waiting.needsYou.map((n) => (
              <li key={n.key ?? n.label}>
                <Name who={n} onOpen={onOpen} /> {t('journal.needs-you')}
              </li>
            ))}
            {waiting.reminders.map((e) => (
              <li key={e.id}>
                {t('journal.reminder-from', { day: e.day })} <Data>{e.text}</Data>{' '}
                <button
                  type="button"
                  className="action"
                  onClick={() => {
                    onTick(e.id);
                  }}
                >
                  {t('journal.tick')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>{t('journal.entries')}</h3>
      {view.entries.length === 0 ? (
        <p className="muted">{t('journal.none')}</p>
      ) : (
        <ul className="entries">
          {view.entries.map((e) => (
            <li key={e.id}>
              <Entry entry={e} t={t} onTick={onTick} />
            </li>
          ))}
        </ul>
      )}
      <form
        className="journal-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim() === '') return;
          void onAdd(meeting ? 'meeting' : 'reminder', draft, view.day).then((outcome) => {
            if (outcome.ok) setDraft('');
          });
        }}
      >
        <input
          type="text"
          value={draft}
          placeholder={t('journal.text')}
          aria-label={t('journal.text')}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />{' '}
        <label>
          <input
            type="checkbox"
            checked={meeting}
            onChange={(event) => {
              setMeeting(event.target.checked);
            }}
          />{' '}
          {t('journal.as-meeting')}
        </label>{' '}
        <button type="submit" className="action" disabled={draft.trim() === ''}>
          {t('journal.add')}
        </button>
      </form>
      {!inline && (
        <div className="buttons">
          <button type="button" className="action" onClick={onClose}>
            {t('journal.close')}
          </button>
        </div>
      )}
    </>,
  );
}
