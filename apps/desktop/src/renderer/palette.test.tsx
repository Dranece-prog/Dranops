import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { translator } from '../shared/i18n.js';
import {
  matchScore,
  noteLabel,
  PaletteDialog,
  searchPalette,
  type PaletteItem,
} from './palette.js';

const t = translator('en');
const item = (id: string, label: string, kind: PaletteItem['kind'] = 'action'): PaletteItem => ({
  id,
  kind,
  label,
  run: () => undefined,
});

describe('noteLabel', () => {
  const base = { id: 'n1', at: '2026-01-01T08:00:00.000Z', author: 'agent' as const };

  it('names a note by where it is and its first line', () => {
    expect(
      noteLabel({
        ...base,
        text: '  The cache key lacks the locale.\nSee the test.',
        ticketId: 'WEB-1',
      }),
    ).toBe('WEB-1 The cache key lacks the locale.');
    expect(noteLabel({ ...base, text: 'Short', instanceKey: 'i1' })).toBe('Short');
  });

  it('cuts a long first line', () => {
    const label = noteLabel({ ...base, text: 'x'.repeat(200) });
    expect(label).toHaveLength(80);
    expect(label.endsWith('…')).toBe(true);
  });
});

describe('matchScore', () => {
  it('ranks a start before a word start, before a part of a word, before letters in order', () => {
    const start = matchScore('Journal', 'jou');
    const word = matchScore('Open the journal', 'jou');
    const inside = matchScore('Sojourn', 'jou');
    const spread = matchScore('Join our team', 'jou');
    expect(start).toBeGreaterThan(word ?? 0);
    expect(word).toBeGreaterThan(inside ?? 0);
    expect(inside).toBeGreaterThan(spread ?? 0);
    expect(spread).toBeGreaterThan(0);
  });

  it('ignores case and accents, and finds nothing when a letter is missing', () => {
    expect(matchScore('Réglages', 'regl')).toBeDefined();
    expect(matchScore('WEB-1 Fix the checkout', 'web-1')).toBeDefined();
    expect(matchScore('Journal', 'jx')).toBeUndefined();
  });
});

describe('searchPalette', () => {
  const items = [
    item('a', 'New instance'),
    item('b', 'Journal'),
    item('c', 'WEB-1 Fix the checkout button', 'instance'),
    item('d', 'web-shop', 'project'),
  ];

  it('lists everything, in order, when nothing is typed', () => {
    expect(searchPalette(items, '').map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps what matches, the best first, words in any order', () => {
    expect(searchPalette(items, 'web').map((i) => i.id)).toEqual(['c', 'd']);
    expect(searchPalette(items, 'checkout web').map((i) => i.id)).toEqual(['c']);
    expect(searchPalette(items, 'zzz')).toEqual([]);
  });

  it('keeps at most the number asked', () => {
    expect(searchPalette(items, '', 2)).toHaveLength(2);
  });
});

describe('PaletteDialog', () => {
  it('shows the field and the results with their kind', () => {
    const markup = renderToStaticMarkup(
      <PaletteDialog
        items={[item('c', 'WEB-1 Fix', 'instance')]}
        t={t}
        onClose={() => undefined}
      />,
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain(
      'placeholder="Type to find an action, an instance, a project, a ticket, a note…"',
    );
    expect(markup).toContain('WEB-1 Fix');
    expect(markup).toContain('Instance');
  });
});
