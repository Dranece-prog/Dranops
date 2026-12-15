// The place a terminal is shown in. The terminal itself lives outside React
// (terminal-views.ts): this only lends it a container while on screen, with its
// tools: search, copy the whole output, clear, and files dropped on it.

import { useEffect, useRef, useState } from 'react';

import type { DesktopApi } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { dropText } from './terminal-input.js';
import type { TerminalViews } from './terminal-views.js';

export function TerminalPane({
  id,
  views,
  api,
  wsl,
  t,
  onSendSelection,
}: {
  readonly id: string;
  readonly views: TerminalViews;
  readonly api: DesktopApi;
  /** The program runs in WSL: dropped files are given as Linux paths. */
  readonly wsl: boolean;
  readonly t: Translate;
  /** Given for a support session's SSH terminal: sends the selection to the session. */
  readonly onSendSelection?: (text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [missing, setMissing] = useState(false);
  const [copied, setCopied] = useState(false);
  // A session started again under the same id is a new terminal: mount it.
  const generation = views.generation(id);

  useEffect(() => {
    const container = ref.current;
    if (!container) return undefined;
    views.mount(id, container);
    return () => {
      views.unmount(id, container);
    };
  }, [id, views, generation]);

  useEffect(
    () =>
      views.onSearch((asked) => {
        if (asked === id) setSearching(true);
      }),
    [id, views],
  );

  const find = (backwards: boolean) => {
    setMissing(!views.find(id, query, backwards));
  };

  return (
    <div className="terminal-frame">
      <div className="terminal-tools">
        {searching ? (
          <span className="terminal-search">
            <input
              // The field the user just opened takes the keys.
              autoFocus
              type="search"
              aria-label={t('terminal.search')}
              placeholder={t('terminal.search')}
              className={missing ? 'missing' : undefined}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setMissing(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') find(event.shiftKey);
                if (event.key === 'Escape') {
                  setSearching(false);
                  views.get(id).term.focus();
                }
              }}
            />
            {missing && <span className="muted">{t('terminal.not-found')}</span>}
          </span>
        ) : (
          <button
            type="button"
            className="tool"
            onClick={() => {
              setSearching(true);
            }}
          >
            {t('terminal.search')}
          </button>
        )}
        <button
          type="button"
          className="tool"
          onClick={() => {
            void api.invoke('clipboard:write', views.text(id)).then(() => {
              setCopied(true);
              setTimeout(() => {
                setCopied(false);
              }, 1500);
            });
          }}
        >
          {copied ? t('terminal.copied') : t('terminal.copy-all')}
        </button>
        <button
          type="button"
          className="tool"
          onClick={() => {
            views.clear(id);
          }}
        >
          {t('terminal.clear')}
        </button>
        {onSendSelection && (
          <button
            type="button"
            className="tool"
            onClick={() => {
              onSendSelection(views.selection(id));
            }}
          >
            {t('support.send-selection')}
          </button>
        )}
      </div>
      <div
        className="terminal-pane"
        data-data=""
        ref={ref}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          const paths = [...event.dataTransfer.files]
            .map((file) => api.pathForFile(file))
            .filter((path) => path !== '');
          views.paste(id, dropText(paths, wsl));
        }}
      />
    </div>
  );
}
