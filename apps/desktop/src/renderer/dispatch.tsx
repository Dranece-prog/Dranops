// The launch card: what to start, on which branch and how, with what the start
// would do shown above its button. Every choice stays editable; the preview is
// the command line's own dry run, so the card and a start never disagree.

import { useEffect, useState } from 'react';

import type {
  BranchPlanView,
  LaunchChoice,
  Message,
  Outcome,
  ProjectView,
  StartPreviewView,
  TemplateView,
  TicketView,
} from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { Data } from './views.js';
import { WorkflowChoice } from './workflow.js';

/** The job scopes, as the command line names them; `full` is the default. */
export const SCOPES = ['full', 'analyse', 'implement', 'test', 'review'] as const;

const SCOPE_LABEL = {
  full: 'scope.full',
  analyse: 'scope.analyse',
  implement: 'scope.implement',
  test: 'scope.test',
  review: 'scope.review',
} as const;

/** The choice without these fields. */
export function omit(choice: LaunchChoice, ...fields: (keyof LaunchChoice)[]): LaunchChoice {
  return Object.fromEntries(
    Object.entries(choice).filter(([field]) => !fields.includes(field as keyof LaunchChoice)),
  );
}

/** How long the card waits after a change before asking for a new preview. */
export const PREVIEW_DELAY_MS = 300;

export type PreviewResult =
  | { readonly ok: true; readonly preview: StartPreviewView }
  | { readonly ok: false; readonly error: Message };

/** The projects a choice works in besides its main one. */
export function otherProjects(
  choice: LaunchChoice,
  tickets: readonly TicketView[],
): { readonly key: string; readonly fromTicket: boolean; readonly chosen: boolean }[] {
  const ticket = tickets.find((tk) => tk.id === choice.ticket);
  const main = choice.project ?? ticket?.projectKeys[0];
  const fromTicket = (ticket?.projectKeys ?? []).filter((k) => k !== main);
  const added = choice.addProjects ?? [];
  const without = choice.withoutProjects ?? [];
  return [
    ...fromTicket.map((key) => ({ key, fromTicket: true, chosen: !without.includes(key) })),
    ...added
      .filter((key) => !fromTicket.includes(key))
      .map((key) => ({ key, fromTicket: false, chosen: true })),
  ];
}

/** Turns a project on or off for a choice: a ticket's project is left out, another is added. */
export function toggleProject(
  choice: LaunchChoice,
  tickets: readonly TicketView[],
  key: string,
  on: boolean,
): LaunchChoice {
  const ticket = tickets.find((tk) => tk.id === choice.ticket);
  const ofTicket = ticket?.projectKeys.includes(key) === true;
  const without = (choice.withoutProjects ?? []).filter((k) => k !== key);
  const added = (choice.addProjects ?? []).filter((k) => k !== key);
  const rest = omit(choice, 'withoutProjects', 'addProjects');
  const nextWithout = ofTicket && !on ? [...without, key] : without;
  const nextAdded = !ofTicket && on ? [...added, key] : added;
  return {
    ...rest,
    ...(nextWithout.length > 0 ? { withoutProjects: nextWithout } : {}),
    ...(nextAdded.length > 0 ? { addProjects: nextAdded } : {}),
  };
}

/** One line per project: where the work goes and on which branch. */
export function describePlan(project: StartPreviewView['projects'][number], t: Translate): string {
  const where = project.worktree
    ? t('plan.worktree', { path: project.path })
    : t('plan.folder', { path: project.path });
  const plan: BranchPlanView = project.plan;
  switch (plan.mode) {
    case 'create':
      return `${where} ${t('plan.create', { name: plan.name, from: plan.from })}`;
    case 'join':
      return `${where} ${t(plan.remoteOnly ? 'plan.join-remote' : 'plan.join', { name: plan.name })}`;
    case 'detached':
      return `${where} ${t('plan.detached', { from: plan.from })}`;
    case 'stay':
      return `${where} ${
        project.current !== undefined
          ? t('plan.stay', { name: project.current })
          : t('plan.stay-plain')
      }`;
  }
}

/** A fetch asked from the card: running, done, or why it failed. */
export interface Fetching {
  readonly project: string;
  readonly state: 'busy' | 'done' | Message;
}

export function PreviewPanel({
  result,
  t,
  onAnother,
  onFetch,
  fetching,
}: {
  readonly result: PreviewResult | undefined;
  readonly t: Translate;
  readonly onAnother: (project: string) => void;
  readonly onFetch: (project: string) => void;
  readonly fetching: Fetching | undefined;
}) {
  if (result === undefined) return <p className="muted preview">{t('launch.checking')}</p>;
  if (!result.ok) {
    return (
      <p className="preview error">
        {t('launch.preview-failed')} <Data>{t(result.error.key, result.error.params)}</Data>
      </p>
    );
  }
  const { preview } = result;
  return (
    <div className="preview" aria-live="polite">
      {preview.stopped !== undefined && (
        <p className="muted">{t('launch.distro-stopped', { distro: preview.stopped })}</p>
      )}
      {preview.agent !== undefined && <p>{t('launch.runs-as', { agent: preview.agent })}</p>}
      {preview.projects.length > 0 && (
        <ul className="plan">
          {preview.projects.map((p) => (
            <li key={p.key}>
              <Data>{p.key}</Data> <Data>{describePlan(p, t)}</Data>{' '}
              <button
                type="button"
                className="link"
                disabled={fetching?.state === 'busy'}
                onClick={() => {
                  onFetch(p.key);
                }}
              >
                {fetching?.project === p.key && fetching.state === 'busy'
                  ? t('launch.fetching')
                  : t('launch.fetch', { project: p.key })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {fetching?.state === 'done' && (
        <p className="muted">{t('launch.fetched', { project: fetching.project })}</p>
      )}
      {fetching !== undefined && typeof fetching.state === 'object' && (
        <p className="error">
          {t('launch.fetch-failed')} <Data>{t(fetching.state.key, fetching.state.params)}</Data>
        </p>
      )}
      {preview.leftOut.map((key) => (
        <p key={key} className="left-out">
          {t('launch.left-out', { project: key })}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              onAnother(key);
            }}
          >
            {t('launch.another')}
          </button>
        </p>
      ))}
      {preview.warnings.length > 0 && (
        <ul className="warnings">
          {preview.warnings.map((w) => (
            <li key={w}>
              <Data>{w}</Data>
            </li>
          ))}
        </ul>
      )}
      {preview.blockers.length > 0 && (
        <ul className="blockers">
          {preview.blockers.map((b) => (
            <li key={b}>
              <Data>{b}</Data>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DispatchCard({
  projects,
  tickets,
  efforts,
  templates = [],
  models = [],
  initial,
  t,
  preview,
  onStart,
  onCancel,
  onAnother,
  onFetch,
  onEditTemplates,
  masterName,
}: {
  readonly projects: readonly ProjectView[];
  readonly tickets: readonly TicketView[];
  readonly efforts: readonly string[];
  /** Workflow templates a ticket's instance can follow, and the models of its steps. */
  readonly templates?: readonly TemplateView[];
  readonly models?: readonly string[];
  readonly initial: LaunchChoice;
  readonly t: Translate;
  /** The command line's dry run for a choice. */
  readonly preview: (choice: LaunchChoice) => Promise<PreviewResult>;
  readonly onStart: (choice: LaunchChoice) => void;
  readonly onCancel: () => void;
  /** Opens a card for one more instance, on a project of another side. */
  readonly onAnother: (choice: LaunchChoice) => void;
  /** Fetches origin for a project, when the user asks. */
  readonly onFetch: (project: string) => Promise<Outcome>;
  readonly onEditTemplates?: () => void;
  /** The feature of the master the start is a child of. */
  readonly masterName?: string;
}) {
  const [choice, setChoice] = useState<LaunchChoice>(initial);
  const [result, setResult] = useState<{ for: string; value: PreviewResult } | undefined>();
  const [fetching, setFetching] = useState<Fetching | undefined>();
  /** Counts the fetches done: the repositories are checked again after each. */
  const [round, setRound] = useState(0);
  const asked = `${String(round)} ${JSON.stringify(choice)}`;
  const fetch = (project: string) => {
    setFetching({ project, state: 'busy' });
    void onFetch(project).then((outcome) => {
      setFetching({ project, state: outcome.ok ? 'done' : outcome.error });
      if (outcome.ok) setRound((n) => n + 1);
    });
  };
  // A new preview a moment after the last change; an older answer is dropped.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void preview(choice).then((value) => {
        if (live) setResult({ for: asked, value });
      });
    }, PREVIEW_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked, choice, preview]);
  const current = result?.for === asked ? result.value : undefined;
  const blocked = current?.ok === true && current.preview.blockers.length > 0;
  const suggestions = current?.ok === true ? (current.preview.projects[0]?.suggestions ?? []) : [];
  // The last answer, even an older one: the box stays while the next check runs.
  const managed = result?.value.ok === true && result.value.preview.agent === 'project-manager';

  const set = (field: keyof LaunchChoice, value: string | boolean | undefined) => {
    setChoice((before) => {
      const rest = omit(before, field);
      return value === undefined || value === '' || value === false
        ? rest
        : { ...rest, [field]: value };
    });
  };
  const open = tickets.filter(
    (tk) =>
      tk.state === 'open' &&
      (choice.project === undefined || tk.projectKeys.includes(choice.project)),
  );
  const others = otherProjects(choice, tickets);
  const addable = projects.filter(
    (p) =>
      p.key !== (choice.project ?? tickets.find((tk) => tk.id === choice.ticket)?.projectKeys[0]) &&
      !others.some((o) => o.key === p.key),
  );

  return (
    <div className="overlay" role="presentation">
      <form
        className="dialog dispatch"
        role="dialog"
        aria-modal="true"
        aria-label={t('launch.heading')}
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) onStart(choice);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h2>{t('launch.heading')}</h2>
        {choice.master !== undefined && (
          <p className="muted">
            <Data>
              {t('launch.under-master', { name: masterName ?? choice.master.slice(0, 8) })}
            </Data>
          </p>
        )}
        <div className="dispatch-grid">
          <label>
            {t('launch.project')}
            <select
              aria-label={t('launch.project')}
              value={choice.project ?? ''}
              onChange={(event) => {
                const key = event.target.value;
                setChoice((before) => {
                  const rest = omit(
                    before,
                    'project',
                    'ticket',
                    'addProjects',
                    'withoutProjects',
                    'branch',
                  );
                  return key === '' ? rest : { ...rest, project: key };
                });
              }}
            >
              <option value="">{t('launch.none')}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.key} data-data="">
                  {p.key} — {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('launch.ticket')}
            <select
              aria-label={t('launch.ticket')}
              value={choice.ticket ?? ''}
              onChange={(event) => {
                const id = event.target.value;
                setChoice((before) => {
                  // A workflow runs on a ticket: none, no workflow.
                  const rest = omit(
                    before,
                    'ticket',
                    'addProjects',
                    'withoutProjects',
                    'branch',
                    ...(id === '' ? (['workflow', 'modes', 'stepModels'] as const) : []),
                  );
                  return id === '' ? rest : { ...rest, ticket: id };
                });
              }}
            >
              <option value="">{t('launch.none')}</option>
              {open.map((tk) => (
                <option key={tk.id} value={tk.id} data-data="">
                  {tk.id} — {tk.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('launch.scope')}
            <select
              aria-label={t('launch.scope')}
              value={choice.scope ?? 'full'}
              onChange={(event) => {
                set('scope', event.target.value === 'full' ? undefined : event.target.value);
              }}
            >
              {SCOPES.map((scope) => (
                <option key={scope} value={scope}>
                  {t(SCOPE_LABEL[scope])}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('launch.branch')}
            <input
              aria-label={t('launch.branch')}
              type="text"
              list="branch-suggestions"
              placeholder={t('launch.branch-auto')}
              disabled={choice.noBranch === true}
              value={choice.branch ?? ''}
              onChange={(event) => {
                set('branch', event.target.value.trim());
              }}
            />
            <datalist id="branch-suggestions">
              {suggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={choice.noBranch === true}
              onChange={(event) => {
                set('noBranch', event.target.checked);
              }}
            />
            {t('launch.no-branch')}
          </label>
          {choice.ticket !== undefined &&
            (choice.scope ?? 'full') === 'full' &&
            choice.agent === undefined &&
            (managed || choice.noManager === true) && (
              <label className="check">
                <input
                  type="checkbox"
                  aria-label={t('launch.no-manager')}
                  checked={choice.noManager === true}
                  onChange={(event) => {
                    set('noManager', event.target.checked);
                  }}
                />
                {t('launch.no-manager')}
              </label>
            )}
          <label>
            {t('launch.agent')}
            <input
              aria-label={t('launch.agent')}
              type="text"
              placeholder={t('launch.default')}
              value={choice.agent ?? ''}
              onChange={(event) => {
                set('agent', event.target.value.trim());
              }}
            />
          </label>
          <label>
            {t('launch.model')}
            <input
              aria-label={t('launch.model')}
              type="text"
              placeholder={t('launch.default')}
              value={choice.model ?? ''}
              onChange={(event) => {
                set('model', event.target.value.trim());
              }}
            />
          </label>
          <label>
            {t('launch.effort')}
            <select
              aria-label={t('launch.effort')}
              value={choice.effort ?? ''}
              onChange={(event) => {
                set('effort', event.target.value);
              }}
            >
              <option value="">{t('launch.default')}</option>
              {efforts.map((level) => (
                <option key={level} value={level} data-data="">
                  {level}
                </option>
              ))}
            </select>
          </label>
        </div>
        {(choice.project !== undefined || choice.ticket !== undefined) && (
          <fieldset className="more-projects">
            <legend>{t('launch.more-projects')}</legend>
            {others.map((o) => (
              <label key={o.key} className="check">
                <input
                  type="checkbox"
                  checked={o.chosen}
                  onChange={(event) => {
                    setChoice((before) =>
                      toggleProject(before, tickets, o.key, event.target.checked),
                    );
                  }}
                />
                <Data>{o.key}</Data>
              </label>
            ))}
            {addable.length > 0 && (
              <select
                aria-label={t('launch.add-project')}
                value=""
                onChange={(event) => {
                  const key = event.target.value;
                  if (key !== '') setChoice((before) => toggleProject(before, tickets, key, true));
                }}
              >
                <option value="">{t('launch.add-project')}</option>
                {addable.map((p) => (
                  <option key={p.id} value={p.key} data-data="">
                    {p.key} — {p.name}
                  </option>
                ))}
              </select>
            )}
          </fieldset>
        )}
        {choice.ticket !== undefined && templates.length > 0 && (
          <WorkflowChoice
            templates={templates}
            models={models}
            choice={choice}
            t={t}
            onChange={setChoice}
            onEditTemplates={() => {
              onEditTemplates?.();
            }}
          />
        )}
        <label>
          {t('launch.prompt')}
          <textarea
            aria-label={t('launch.prompt')}
            rows={3}
            value={choice.prompt ?? ''}
            onChange={(event) => {
              set('prompt', event.target.value);
            }}
          />
        </label>
        <PreviewPanel
          result={current}
          t={t}
          onFetch={fetch}
          fetching={fetching}
          onAnother={(key) => {
            onAnother({
              project: key,
              ...(choice.ticket !== undefined ? { ticket: choice.ticket } : {}),
              ...(choice.scope !== undefined ? { scope: choice.scope } : {}),
            });
          }}
        />
        <div className="dialog-actions">
          <button type="button" className="action" onClick={onCancel}>
            {t('launch.cancel')}
          </button>
          <button
            type="submit"
            className="action primary"
            disabled={blocked}
            title={blocked ? t('launch.blocked') : undefined}
          >
            {t('launch.start')}
          </button>
        </div>
      </form>
    </div>
  );
}
