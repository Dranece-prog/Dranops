// Support in the window: the form of a new support request, and a support
// session's request with its servers, each of which opens an SSH terminal.

import { checkSupportRequest, SUPPORT_CHANNELS, type SupportProblem } from '@dranops/core';
import { Fragment, useState } from 'react';

import type {
  InstanceView,
  LaunchChoice,
  MaskedView,
  Outcome,
  ProjectView,
  RunView,
  SupportTemplateView,
} from '../shared/contract.js';
import type { MessageKey, Translate } from '../shared/i18n.js';
import { Data } from './views.js';

export interface SupportForm {
  readonly channel: string;
  readonly summary: string;
  readonly ticket: string;
  readonly target: string;
  /** One server per line. */
  readonly servers: string;
  /** `host` or `wsl:<distro>`. */
  readonly sshSide: string;
}

export const emptySupportForm = (): SupportForm => ({
  channel: 'chat',
  summary: '',
  ticket: '',
  target: '',
  servers: '',
  sshSide: 'host',
});

const CHANNEL_KEY: Readonly<Record<(typeof SUPPORT_CHANNELS)[number], MessageKey>> = {
  chat: 'support.channel-chat',
  ticket: 'support.channel-ticket',
  phone: 'support.channel-phone',
  email: 'support.channel-email',
};

const channelText = (channel: string, t: Translate): string => {
  const known = SUPPORT_CHANNELS.find((c) => c === channel);
  return known !== undefined ? t(CHANNEL_KEY[known]) : channel;
};

/** This computer, then each distribution a project lives in: keys and SSH configuration differ. */
export function supportSides(projects: readonly ProjectView[]): string[] {
  const sides = ['host'];
  for (const p of projects) {
    if (p.environment.startsWith('wsl:') && !sides.includes(p.environment))
      sides.push(p.environment);
  }
  return sides;
}

export function sideText(side: string, t: Translate): string {
  return side.startsWith('wsl:')
    ? t('support.side-wsl', { distro: side.slice('wsl:'.length) })
    : t('support.side-host');
}

/** The choice that starts the request, once it is complete, and what is wrong in it. */
export function supportChoice(form: SupportForm): {
  readonly choice?: LaunchChoice;
  readonly problems: readonly SupportProblem[];
} {
  const servers = form.servers.split('\n');
  const checked = checkSupportRequest({
    channel: form.channel,
    summary: form.summary,
    ticket: form.ticket,
    target: form.target,
    servers,
    sshSide: form.sshSide,
  });
  if (!checked.ok) return { problems: checked.problems };
  const { channel, summary, ticket, target } = checked.request;
  return {
    choice: {
      role: 'support',
      support: {
        channel,
        summary,
        ...(ticket !== undefined ? { ticket } : {}),
        target,
        servers: checked.request.servers,
        sshSide: form.sshSide.trim(),
      },
    },
    problems: [],
  };
}

export function SupportDialog({
  sides,
  initial = emptySupportForm(),
  template,
  t,
  onStart,
  onCancel,
  onSaveTemplate,
}: {
  readonly sides: readonly string[];
  readonly initial?: SupportForm;
  /** The folder each session is cloned from, when one is set. */
  readonly template?: SupportTemplateView;
  readonly t: Translate;
  readonly onStart: (choice: LaunchChoice) => void;
  readonly onCancel: () => void;
  /** Sets the template, or clears it with undefined; the answer says why it was refused. */
  readonly onSaveTemplate: (template: SupportTemplateView | undefined) => Promise<Outcome>;
}) {
  const [form, setForm] = useState<SupportForm>(initial);
  const { choice, problems } = supportChoice(form);
  const set = (field: keyof SupportForm) => (value: string) => {
    setForm({ ...form, [field]: value });
  };
  // A server ssh would not take is said at once; a missing field only stops the start.
  const badServers = problems.flatMap((p) =>
    p.field === 'servers' && p.server !== undefined ? [p.server] : [],
  );
  return (
    <div className="overlay" role="presentation">
      <div
        className="dialog support-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('support.new')}
      >
        <h2>{t('support.new')}</h2>
        <p className="muted">{t('support.explain')}</p>
        <label>
          {t('support.channel')}{' '}
          <select
            value={form.channel}
            onChange={(event) => {
              set('channel')(event.target.value);
            }}
          >
            {SUPPORT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {t(CHANNEL_KEY[c])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('support.summary')}{' '}
          <textarea
            rows={3}
            data-data=""
            value={form.summary}
            onChange={(event) => {
              set('summary')(event.target.value);
            }}
          />
        </label>
        <label>
          {t('support.ticket')}{' '}
          <input
            value={form.ticket}
            onChange={(event) => {
              set('ticket')(event.target.value);
            }}
          />
        </label>
        <label>
          {t('support.target')}{' '}
          <input
            value={form.target}
            onChange={(event) => {
              set('target')(event.target.value);
            }}
          />
        </label>
        <label>
          {t('support.servers')}{' '}
          <textarea
            rows={3}
            data-data=""
            value={form.servers}
            onChange={(event) => {
              set('servers')(event.target.value);
            }}
          />
        </label>
        {badServers.map((server) => (
          <p key={server} className="problem">
            <Data>{t('support.bad-server', { server })}</Data>
          </p>
        ))}
        <label>
          {t('support.side')}{' '}
          <select
            value={form.sshSide}
            onChange={(event) => {
              set('sshSide')(event.target.value);
            }}
          >
            {sides.map((side) => (
              <option key={side} value={side}>
                {sideText(side, t)}
              </option>
            ))}
          </select>
        </label>
        <TemplateSection template={template} sides={sides} t={t} onSave={onSaveTemplate} />
        <button
          type="button"
          className="action primary"
          disabled={choice === undefined}
          onClick={() => {
            if (choice !== undefined) onStart(choice);
          }}
        >
          {t('support.start')}
        </button>{' '}
        <button type="button" className="action" onClick={onCancel}>
          {t('support.cancel')}
        </button>
      </div>
    </div>
  );
}

/**
 * What each support session works in: its own clone of the template, prepared
 * by its command, or an empty folder. Changed here; the command line checks it.
 */
function TemplateSection({
  template,
  sides,
  t,
  onSave,
}: {
  readonly template: SupportTemplateView | undefined;
  readonly sides: readonly string[];
  readonly t: Translate;
  readonly onSave: (template: SupportTemplateView | undefined) => Promise<Outcome>;
}) {
  const [editing, setEditing] = useState<SupportTemplateView | undefined>();
  const [refused, setRefused] = useState<Outcome | undefined>();
  const save = (next: SupportTemplateView | undefined) => {
    void onSave(next).then((outcome) => {
      setRefused(outcome.ok ? undefined : outcome);
      if (outcome.ok) setEditing(undefined);
    });
  };
  if (editing === undefined) {
    return (
      <div className="support-template">
        <p>
          {template === undefined ? (
            t('support.template-none')
          ) : (
            <>
              {t('support.template-clone', {
                path: template.path,
                side: sideText(template.side, t),
              })}
              {template.prepare !== undefined && (
                <> {t('support.template-prepared', { command: template.prepare })}</>
              )}
            </>
          )}{' '}
          <button
            type="button"
            className="action"
            onClick={() => {
              setEditing(template ?? { path: '', side: sides[0] ?? 'host' });
            }}
          >
            {t('support.template-change')}
          </button>
        </p>
      </div>
    );
  }
  const set = (field: keyof SupportTemplateView) => (value: string) => {
    setEditing({ ...editing, [field]: value });
  };
  return (
    <div className="support-template">
      <label>
        {t('support.template-path')}{' '}
        <input
          data-data=""
          value={editing.path}
          onChange={(event) => {
            set('path')(event.target.value);
          }}
        />
      </label>
      <label>
        {t('support.template-side')}{' '}
        <select
          value={editing.side}
          onChange={(event) => {
            set('side')(event.target.value);
          }}
        >
          {sides.map((side) => (
            <option key={side} value={side}>
              {sideText(side, t)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('support.template-prepare')}{' '}
        <input
          data-data=""
          value={editing.prepare ?? ''}
          onChange={(event) => {
            set('prepare')(event.target.value);
          }}
        />
      </label>
      {refused !== undefined && !refused.ok && (
        <p className="problem">{t(refused.error.key, refused.error.params)}</p>
      )}
      <button
        type="button"
        className="action"
        disabled={editing.path.trim() === ''}
        onClick={() => {
          save(editing);
        }}
      >
        {t('support.template-save')}
      </button>{' '}
      <button
        type="button"
        className="action"
        onClick={() => {
          save(undefined);
        }}
      >
        {t('support.template-clear')}
      </button>{' '}
      <button
        type="button"
        className="action"
        onClick={() => {
          setEditing(undefined);
          setRefused(undefined);
        }}
      >
        {t('support.template-keep')}
      </button>
    </div>
  );
}

/** What the filter masked in what was sent: each value's kind and line, or that there was none. */
export function MaskedList({
  masked,
  t,
}: {
  readonly masked: readonly MaskedView[];
  readonly t: Translate;
}) {
  if (masked.length === 0) return <p className="muted">{t('support.nothing-masked')}</p>;
  return (
    <p>
      {t('support.masked')}{' '}
      {masked.map((m, i) => (
        <Fragment key={`${m.kind}-${String(m.line)}-${String(i)}`}>
          {i > 0 && ' '}
          <span className="tag">
            {t('support.masked-line', { kind: t(`secret.${m.kind}`), line: m.line })}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** A support session's request, and its servers' terminals. */
export function SupportPanel({
  instance,
  t,
  onOpenSsh,
}: {
  readonly instance: InstanceView;
  readonly t: Translate;
  readonly onOpenSsh: (server: string) => void;
}) {
  const support = instance.support;
  if (support === undefined) return null;
  return (
    <section className="support-panel" aria-label={t('support.heading')}>
      <h3>{t('support.heading')}</h3>
      <p>
        <Data>{support.summary}</Data>
      </p>
      <dl>
        <dt>{t('support.channel')}</dt>
        <dd>{channelText(support.channel, t)}</dd>
        {support.ticket !== undefined && (
          <>
            <dt>{t('support.ticket')}</dt>
            <dd>
              <Data>{support.ticket}</Data>
            </dd>
          </>
        )}
        <dt>{t('support.target')}</dt>
        <dd>
          <Data>{support.target}</Data>
        </dd>
        <dt>{t('support.side')}</dt>
        <dd>
          <Data>{sideText(support.sshSide, t)}</Data>
        </dd>
      </dl>
      {support.servers.length === 0 ? (
        <p className="muted">{t('support.no-server')}</p>
      ) : (
        <ul className="servers">
          {support.servers.map((server) => (
            <li key={server}>
              <Data>{server}</Data>{' '}
              <button
                type="button"
                className="action"
                onClick={() => {
                  onOpenSsh(server);
                }}
              >
                {t('support.open-ssh')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The commands run from a session's cards: each shown in full, with a button
 * that sends its output and exit code, and what the filter masked once sent.
 * The filter is on unless the user turns it off, and says so while off.
 */
export function SupportRuns({
  runs,
  filtered,
  t,
  onFilter,
  onSend,
}: {
  readonly runs: readonly RunView[];
  readonly filtered: boolean;
  readonly t: Translate;
  readonly onFilter: (enabled: boolean) => void;
  readonly onSend: (card: string) => void;
}) {
  return (
    <section className="support-runs" aria-label={t('support.commands')}>
      <label className="check">
        <input
          type="checkbox"
          checked={filtered}
          onChange={(event) => {
            onFilter(event.target.checked);
          }}
        />{' '}
        {t('support.filter')}
      </label>
      {!filtered && <p className="warning">{t('support.filter-off')}</p>}
      {runs.length > 0 && (
        <>
          <h3>{t('support.commands')}</h3>
          <ul>
            {runs.map((run) => (
              <li key={run.card} className={run.writes ? 'run writes' : 'run'}>
                <span className="muted">
                  {run.server !== undefined ? <Data>{run.server}</Data> : t('support.local')}
                </span>
                <pre className="command" data-data="">
                  {run.command}
                </pre>
                {run.sent !== undefined && (
                  <div className="sent">
                    <p>{t('support.sent', { code: run.sent.exitCode })}</p>
                    {!run.sent.filtered ? (
                      <p className="warning">{t('support.not-filtered')}</p>
                    ) : (
                      <MaskedList masked={run.sent.masked} t={t} />
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="action"
                  onClick={() => {
                    onSend(run.card);
                  }}
                >
                  {t('support.send')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
