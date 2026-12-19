// The command palette: one field to reach an action, an instance, a project,
// a ticket or a note by typing part of its name.

import { useEffect, useRef, useState } from 'react';

import type { NoteView } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { Data } from './views.js';

export const PALETTE_KINDS = [
  'action',
  'setting',
  'instance',
  'project',
  'ticket',
  'note',
] as const;
export type PaletteKind = (typeof PALETTE_KINDS)[number];

export interface PaletteItem {
  readonly id: string;
  readonly kind: PaletteKind;
  /** What it is called; data (an instance's title) or a translated text. */
  readonly label: string;
  readonly run: () => void;
}

/** The longest label a note gets. */
const NOTE_LABEL = 80;

/** A note in the palette: its ticket, then its first line, cut when long. */
export function noteLabel(note: NoteView): string {
  const line = note.text.trim().split('\n')[0]?.trim() ?? '';
  const label = [note.ticketId, line].filter((part) => part !== undefined).join(' ');
  return label.length > NOTE_LABEL ? `${label.slice(0, NOTE_LABEL - 1)}…` : label;
}

const KIND_KEY = {
  action: 'palette.kind.action',
  setting: 'palette.kind.setting',
  instance: 'palette.kind.instance',
  project: 'palette.kind.project',
  ticket: 'palette.kind.ticket',
  note: 'palette.kind.note',
} as const;

/** Lower case, without accents: "Réglages" is found by "regl". */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function wordScore(label: string, word: string): number | undefined {
  if (label.startsWith(word)) return 400;
  const at = label.indexOf(word);
  if (at > 0) return /[\p{L}\p{N}]/u.test(label[at - 1] ?? '') ? 200 : 300;
  // The letters in order, fewer gaps first.
  let from = 0;
  let gaps = 0;
  for (const char of word) {
    const found = label.indexOf(char, from);
    if (found < 0) return undefined;
    gaps += found - from;
    from = found + 1;
  }
  return Math.max(1, 100 - gaps);
}

/** How well a label matches what was typed, higher is better; undefined when it does not. */
export function matchScore(label: string, query: string): number | undefined {
  const text = plain(label);
  let total = 0;
  for (const word of plain(query)
    .split(/\s+/)
    .filter((w) => w !== '')) {
    const score = wordScore(text, word);
    if (score === undefined) return undefined;
    total += score;
  }
  return total;
}

/** The items that match, the best first; all of them, in order, for an empty query. */
export function searchPalette(
  items: readonly PaletteItem[],
  query: string,
  limit = 50,
): PaletteItem[] {
  if (query.trim() === '') return items.slice(0, limit);
  return items
    .flatMap((item, order) => {
      const score = matchScore(item.label, query);
      return score === undefined ? [] : [{ item, score, order }];
    })
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((m) => m.item);
}

export function PaletteDialog({
  items,
  t,
  onClose,
}: {
  readonly items: readonly PaletteItem[];
  readonly t: Translate;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const found = searchPalette(items, query);
  const at = Math.min(chosen, Math.max(found.length - 1, 0));
  const run = (item: PaletteItem | undefined) => {
    if (item === undefined) return;
    onClose();
    item.run();
  };
  return (
    <div
      className="overlay palette-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="dialog palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.open')}
      >
        <input
          ref={field}
          type="text"
          value={query}
          placeholder={t('palette.placeholder')}
          aria-label={t('palette.placeholder')}
          onChange={(event) => {
            setQuery(event.target.value);
            setChosen(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              setChosen(Math.min(at + 1, found.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setChosen(Math.max(at - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              run(found[at]);
            }
          }}
        />
        {found.length === 0 ? (
          <p className="muted">{t('palette.nothing')}</p>
        ) : (
          <ul className="palette-results" role="listbox">
            {found.map((item, i) => (
              <li key={`${item.kind}-${item.id}`} role="option" aria-selected={i === at}>
                <button
                  type="button"
                  className={i === at ? 'palette-item chosen' : 'palette-item'}
                  onMouseEnter={() => {
                    setChosen(i);
                  }}
                  onClick={() => {
                    run(item);
                  }}
                >
                  <span className="palette-kind">{t(KIND_KEY[item.kind])}</span>{' '}
                  <Data>{item.label}</Data>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
