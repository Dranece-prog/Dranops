// The window: receives the overview from the main process and keeps only what
// the user chose (project filter, selected instance) as its own state.

import { useCallback, useEffect, useState } from 'react';

import { LANGUAGES, type Language } from '@dranops/core';

import type { DesktopApi, Message, Outcome, Overview } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { Data, InstanceDetail, InstanceList, MessageText, Quotas, TicketList } from './views.js';

export function App({ api }: { readonly api: DesktopApi }) {
  const [overview, setOverview] = useState<Overview | undefined>();
  const [project, setProject] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();
  const [notice, setNotice] = useState<Message | undefined>();

  useEffect(() => {
    let live = true;
    void api.invoke('overview:get').then((first) => {
      if (live) setOverview((current) => current ?? first);
    });
    const stopUpdates = api.on('overview:update', setOverview);
    const stopFocus = api.on('instance:focus', (key) => {
      setProject(undefined);
      setSelected(key);
    });
    return () => {
      live = false;
      stopUpdates();
      stopFocus();
    };
  }, [api]);

  // The main process needs to know what is on screen: for "seen" and notifications.
  useEffect(() => {
    void api.invoke('instance:show', selected);
  }, [api, selected]);

  const report = useCallback((outcome: Outcome, done: Message) => {
    setNotice(outcome.ok ? done : outcome.error);
  }, []);

  if (!overview) return <p className="loading">{translator('en')('app.loading')}</p>;
  const t = translator(overview.language, overview.pseudo);
  const instances = overview.instances.filter(
    (i) => project === undefined || i.projectKey === project,
  );
  const visible = { ...overview, instances };
  const current = overview.instances.find((i) => i.key === selected);
  const tickets = overview.tickets.filter(
    (ticket) => project === undefined || ticket.projectKeys.includes(project),
  );

  return (
    <div className="app">
      <header>
        <h1>{t('app.title')}</h1>
        {overview.demo && <p className="banner">{t('app.demo')}</p>}
        <Quotas overview={overview} t={t} />
        <div className="tools">
          <button
            type="button"
            className="action"
            onClick={() => {
              void api.invoke('instance:longest-wait').then((key) => {
                if (key === undefined) setNotice({ key: 'shortcut.nothing' });
                else setNotice(undefined);
              });
            }}
          >
            {t('shortcut.longest-wait')}
          </button>
          <label>
            {t('settings.language')}{' '}
            <select
              value={overview.language}
              onChange={(event) => {
                const next = LANGUAGES.find((l) => l === event.target.value);
                if (next !== undefined) {
                  void api.invoke('settings:language', next).then((outcome) => {
                    if (!outcome.ok) setNotice(outcome.error);
                  });
                }
              }}
            >
              {LANGUAGES.map((language: Language) => (
                <option key={language} value={language}>
                  {t(`language.${language}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {(overview.error ?? notice ?? overview.notes[0]) !== undefined && (
        <div className="messages" role="status">
          {overview.error && (
            <p className="error">
              <MessageText message={overview.error} t={t} />
            </p>
          )}
          {notice && (
            <p className="notice">
              <MessageText message={notice} t={t} />
            </p>
          )}
          {overview.notes.map((note) => (
            <p key={`${note.key}${JSON.stringify(note.params ?? {})}`} className="note">
              <MessageText message={note} t={t} />
            </p>
          ))}
        </div>
      )}
      <main>
        <nav className="projects" aria-label={t('projects.heading')}>
          <h2>{t('projects.heading')}</h2>
          {overview.projects.length === 0 ? (
            <p className="empty">{t('projects.empty')}</p>
          ) : (
            <ul>
              <li>
                <button
                  type="button"
                  className={project === undefined ? 'row selected' : 'row'}
                  onClick={() => {
                    setProject(undefined);
                  }}
                >
                  {t('projects.all')}
                </button>
              </li>
              {overview.projects.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={project === p.key ? 'row selected' : 'row'}
                    title={p.path}
                    onClick={() => {
                      setProject(p.key);
                    }}
                  >
                    <Data>{p.key}</Data>{' '}
                    <span className="muted">
                      <Data>{p.name}</Data>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h2>{t('tickets.heading')}</h2>
          <TicketList
            tickets={tickets}
            t={t}
            canStart={!overview.demo}
            onStart={(ticketId) => {
              void api.invoke('ticket:start-terminal', ticketId).then((outcome) => {
                report(outcome, { key: 'ticket.started' });
              });
            }}
          />
        </nav>
        <section className="instances" aria-label={t('instances.heading')}>
          <h2>{t('instances.heading')}</h2>
          <InstanceList overview={visible} selected={selected} t={t} onSelect={setSelected} />
        </section>
        <section className="detail-pane">
          <InstanceDetail
            instance={current}
            now={overview.now}
            t={t}
            onOpenTerminal={(key) => {
              void api.invoke('instance:open-terminal', key).then((outcome) => {
                report(outcome, { key: 'detail.opened' });
              });
            }}
          />
        </section>
      </main>
    </div>
  );
}
