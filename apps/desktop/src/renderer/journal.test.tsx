import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { JournalView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { JournalDialog, shiftDay } from './journal.js';

const en = translator('en');
const fr = translator('fr');
const noop = () => undefined;

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const TODAY: JournalView = {
  day: '2026-12-15',
  today: '2026-12-15',
  done: [
    {
      label: 'WEB-1',
      key: 'k1',
      reports: [{ step: 'plan', outcome: 'done' }],
      gates: [{ step: 'plan', decision: 'approved' }],
      notes: ['Found the cause.'],
      costUsd: 0.5,
    },
  ],
  waiting: {
    proposals: 2,
    gates: [{ label: 'WEB-2', key: 'k2', step: 'review' }],
    needsYou: [{ label: 'API-3', key: 'k3' }],
    reminders: [{ id: 'e1', day: '2026-12-10', kind: 'reminder', text: 'Call', done: false }],
  },
  entries: [{ id: 'e2', day: '2026-12-15', kind: 'meeting', text: 'Review at 14:00', done: true }],
};

const render = (view: JournalView | undefined, t = en) =>
  renderToStaticMarkup(
    <JournalDialog
      view={view}
      t={t}
      onDay={noop}
      onAdd={() => Promise.resolve({ ok: true })}
      onTick={noop}
      onOpen={noop}
      onClose={noop}
    />,
  );

describe('JournalDialog', () => {
  it('shows what was done, what waits today, and the entries to tick off', () => {
    const shown = text(render(TODAY));
    expect(shown).toContain('Journal of 2026-12-15');
    expect(shown).toContain(
      'WEB-1 reported plan (done) · gate of plan: approved · note: Found the cause. · $0.50',
    );
    expect(shown).toContain('Waiting today');
    expect(shown).toContain('Proposals from agents to decide: 2');
    expect(shown).toContain('WEB-2 waits at the gate of review');
    expect(shown).toContain('API-3 needs you');
    expect(shown).toContain('Not ticked off since 2026-12-10: Call');
    expect(shown).toContain('Meeting Review at 14:00');
  });

  it('shows no waiting on another day, and says when nothing was done', () => {
    const past = text(render({ day: '2026-12-14', today: '2026-12-15', done: [], entries: [] }));
    expect(past).toContain('Nothing recorded.');
    expect(past).not.toContain('Waiting today');
    expect(past).toContain('Reminders and meetings None.');
  });

  it('speaks French', () => {
    const shown = text(render(TODAY, fr));
    expect(shown).toContain('Journal du 2026-12-15');
    expect(shown).toContain('API-3 vous attend');
  });
});

describe('shiftDay', () => {
  it('moves a day forward or back, across months and years', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('JournalDialog in a window of its own', () => {
  it('fills the window, without the overlay or a close button', () => {
    const markup = renderToStaticMarkup(
      <JournalDialog
        view={TODAY}
        t={en}
        inline
        onDay={noop}
        onAdd={() => Promise.resolve({ ok: true })}
        onTick={noop}
        onOpen={noop}
        onClose={noop}
      />,
    );
    expect(markup).not.toContain('overlay');
    expect(markup).toContain('journal-window');
    expect(text(markup)).not.toContain('Close');
  });

  it('offers a window of its own from the dialog', () => {
    const markup = renderToStaticMarkup(
      <JournalDialog
        view={TODAY}
        t={en}
        onDay={noop}
        onAdd={() => Promise.resolve({ ok: true })}
        onTick={noop}
        onOpen={noop}
        onClose={noop}
        onDetach={noop}
      />,
    );
    expect(markup).toContain('aria-label="Open in a window of its own"');
  });
});
