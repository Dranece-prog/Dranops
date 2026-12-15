// The editor of a project's launch terminals: commands opened together in an
// instance's shells, each one waiting, if asked, for a port or for a text in
// another terminal of the set.

import { useState } from 'react';

import type { LaunchTerminalView, Message } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { MessageText } from './views.js';

/** One terminal as the editor's fields hold it. */
export interface LaunchRow {
  readonly name: string;
  readonly command: string;
  readonly wait: 'none' | 'port' | 'output';
  readonly port: string;
  /** The terminal of the set whose output it waits for. */
  readonly after: string;
  readonly pattern: string;
}

const EMPTY_ROW: LaunchRow = {
  name: '',
  command: '',
  wait: 'none',
  port: '',
  after: '',
  pattern: '',
};

export function launchRows(terminals: readonly LaunchTerminalView[]): LaunchRow[] {
  return terminals.map((t) => ({
    name: t.name,
    command: t.command,
    wait: t.waitFor?.kind ?? 'none',
    port: t.waitFor?.kind === 'port' ? String(t.waitFor.port) : '',
    after: t.waitFor?.kind === 'output' ? t.waitFor.service : '',
    pattern: t.waitFor?.kind === 'output' ? t.waitFor.pattern : '',
  }));
}

export function rowsDraft(rows: readonly LaunchRow[]): LaunchTerminalView[] {
  return rows.map((row) => ({
    name: row.name,
    command: row.command,
    ...(row.wait === 'port'
      ? { waitFor: { kind: 'port' as const, port: Number(row.port.trim() || Number.NaN) } }
      : row.wait === 'output'
        ? { waitFor: { kind: 'output' as const, service: row.after, pattern: row.pattern } }
        : {}),
  }));
}

export function LaunchSetEditor({
  projectKey,
  terminals,
  problems,
  error,
  t,
  onSave,
  onClose,
}: {
  readonly projectKey: string;
  readonly terminals: readonly LaunchTerminalView[];
  readonly problems: readonly { readonly index: number; readonly message: Message }[];
  readonly error?: Message;
  readonly t: Translate;
  readonly onSave: (terminals: LaunchTerminalView[]) => void;
  readonly onClose: () => void;
}) {
  const [rows, setRows] = useState<LaunchRow[]>(launchRows(terminals));
  const set = (index: number, patch: Partial<LaunchRow>) => {
    setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };
  return (
    <div className="overlay" role="presentation">
      <form
        className="dialog launch-set-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t('launch-set.heading', { project: projectKey })}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(rowsDraft(rows));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <h2>{t('launch-set.heading', { project: projectKey })}</h2>
        <p className="muted">{t('launch-set.explain')}</p>
        {rows.map((row, i) => (
          <fieldset key={i} className="launch-row">
            <label>
              {t('launch-set.name')}
              <input
                value={row.name}
                onChange={(e) => {
                  set(i, { name: e.target.value });
                }}
              />
            </label>
            <label>
              {t('service.command')}
              <input
                value={row.command}
                onChange={(e) => {
                  set(i, { command: e.target.value });
                }}
              />
            </label>
            <label>
              {t('service.wait')}
              <select
                value={row.wait}
                onChange={(e) => {
                  const kind = e.target.value;
                  if (kind === 'none' || kind === 'port' || kind === 'output')
                    set(i, { wait: kind });
                }}
              >
                <option value="none">{t('service.wait-none')}</option>
                <option value="port">{t('service.wait-port')}</option>
                <option value="output">{t('launch-set.wait-output')}</option>
              </select>
            </label>
            {row.wait === 'port' && (
              <label>
                {t('service.port')}
                <input
                  inputMode="numeric"
                  value={row.port}
                  onChange={(e) => {
                    set(i, { port: e.target.value });
                  }}
                />
              </label>
            )}
            {row.wait === 'output' && (
              <>
                <label>
                  {t('launch-set.after')}
                  <select
                    value={row.after}
                    onChange={(e) => {
                      set(i, { after: e.target.value });
                    }}
                  >
                    <option value="" />
                    {rows
                      .filter((other, j) => j !== i && other.name.trim() !== '')
                      .map((other) => (
                        <option key={other.name} value={other.name.trim()}>
                          {other.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {t('service.pattern')}
                  <input
                    value={row.pattern}
                    onChange={(e) => {
                      set(i, { pattern: e.target.value });
                    }}
                  />
                </label>
              </>
            )}
            {problems
              .filter((p) => p.index === i)
              .map((p, k) => (
                <p key={k} className="problem" role="alert">
                  <MessageText message={p.message} t={t} />
                </p>
              ))}
            <button
              type="button"
              onClick={() => {
                setRows(rows.filter((_, j) => j !== i));
              }}
            >
              {t('templates.remove')}
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          onClick={() => {
            setRows([...rows, EMPTY_ROW]);
          }}
        >
          {t('launch-set.add')}
        </button>
        {error !== undefined && (
          <p className="problem" role="alert">
            <MessageText message={error} t={t} />
          </p>
        )}
        <div className="actions">
          <button type="submit">{t('templates.save')}</button>
          <button type="button" onClick={onClose}>
            {t('templates.close')}
          </button>
        </div>
      </form>
    </div>
  );
}
