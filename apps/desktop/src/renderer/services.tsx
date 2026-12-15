// The services: a column in the overview with each one's indicator, its
// detail with its logs, and the editor. A secret's value is typed here and
// sent once; the window never receives one back.

import { useState, type ReactNode } from 'react';

import type {
  Message,
  ServiceDraftView,
  ServiceProblemView,
  ServiceRunView,
  ServiceView,
} from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { Data, MessageText } from './views.js';

/** Where a service stands, in a few words; why it fails when it does. */
export function serviceLine(run: ServiceRunView | undefined, t: Translate): string {
  if (run === undefined || run.state === 'stopped') return t('service.state-stopped');
  if (run.state === 'waiting') return t('service.state-waiting');
  if (run.health === 'failing' && run.reason !== undefined) {
    return t('service.state-failing', { reason: t(run.reason.key, run.reason.params) });
  }
  if (run.health === 'healthy') return t('service.state-healthy');
  if (run.state === 'exited') return t('service.state-stopped');
  return t('service.state-starting');
}

/** The indicator's colour: red for a failure, green when healthy, grey when stopped. */
function healthOf(run: ServiceRunView | undefined): ServiceRunView['health'] {
  return run?.health ?? 'stopped';
}

export function ServiceList({
  services,
  runs,
  selected,
  t,
  onSelect,
  onNew,
}: {
  readonly services: readonly ServiceView[];
  readonly runs: readonly ServiceRunView[];
  readonly selected: string | undefined;
  readonly t: Translate;
  readonly onSelect: (id: string) => void;
  readonly onNew: () => void;
}) {
  return (
    <section className="services" aria-label={t('services.heading')}>
      <h2>
        {t('services.heading')}{' '}
        <button type="button" className="link" onClick={onNew}>
          {t('services.new')}
        </button>
      </h2>
      {services.length === 0 ? (
        <p className="empty">{t('services.empty')}</p>
      ) : (
        <ul>
          {services.map((s) => {
            const run = runs.find((r) => r.id === s.id);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={selected === s.id ? 'row selected' : 'row'}
                  data-service={s.id}
                  title={serviceLine(run, t)}
                  onClick={() => {
                    onSelect(s.id);
                  }}
                >
                  <span className={`indicator health-${healthOf(run)}`} aria-hidden="true" />{' '}
                  <Data>{s.name}</Data>
                  {s.projectKey !== undefined && (
                    <>
                      {' '}
                      <span className="muted">
                        <Data>{s.projectKey}</Data>
                      </span>
                    </>
                  )}
                  {run?.health === 'failing' && (
                    <span className="service-reason">{serviceLine(run, t)}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface ServiceActions {
  readonly start: (id: string) => void;
  readonly stop: (id: string) => void;
  readonly restart: (id: string) => void;
  readonly edit: (id: string) => void;
  readonly remove: (id: string) => void;
}

function waitText(service: ServiceView, t: Translate): string | undefined {
  const wait = service.waitFor;
  if (wait === undefined) return undefined;
  return wait.kind === 'port'
    ? t('service.waits-port', { port: String(wait.port) })
    : t('service.waits-output', { pattern: wait.pattern, service: wait.service });
}

export function ServiceDetail({
  service,
  run,
  t,
  actions,
  logs,
}: {
  readonly service: ServiceView;
  readonly run: ServiceRunView | undefined;
  readonly t: Translate;
  readonly actions: ServiceActions;
  /** The terminal of its last run. */
  readonly logs: ReactNode;
}) {
  // Removing asks a second click: the service's secrets go with it.
  const [removing, setRemoving] = useState(false);
  const active = run?.state === 'running' || run?.state === 'waiting';
  const wait = waitText(service, t);
  return (
    <section className="service-detail" aria-label={service.name}>
      <div className="service-summary">
        <h2>
          <span className={`indicator health-${healthOf(run)}`} aria-hidden="true" />{' '}
          <Data>{service.name}</Data>
        </h2>
        <p className={run?.health === 'failing' ? 'service-reason' : 'muted'}>
          {serviceLine(run, t)}
        </p>
        <dl>
          <dt>{t('service.command')}</dt>
          <dd>
            <code>
              <Data>{service.command}</Data>
            </code>
          </dd>
          <dt>{t('service.side')}</dt>
          <dd>
            <Data>{service.side}</Data>
            {service.projectKey !== undefined && (
              <>
                {' · '}
                <Data>{service.projectKey}</Data>
              </>
            )}
          </dd>
          {service.port !== undefined && (
            <>
              <dt>{t('service.port')}</dt>
              <dd>
                <Data>{service.port}</Data>
              </dd>
            </>
          )}
          {service.variables.length > 0 && (
            <>
              <dt>{t('service.variables')}</dt>
              <dd>
                {service.variables.map((v) => (
                  <div key={v.name}>
                    <code>
                      <Data>
                        {v.secret === true
                          ? `${v.name} (${t('service.secret')})`
                          : `${v.name}=${v.value ?? ''}`}
                      </Data>
                    </code>
                  </div>
                ))}
              </dd>
            </>
          )}
        </dl>
        {wait !== undefined && <p className="muted">{wait}</p>}
        {service.projectMissing === true && (
          <p className="service-reason">{t('service.project-missing')}</p>
        )}
        <div className="actions">
          {active ? (
            <button
              type="button"
              onClick={() => {
                actions.stop(service.id);
              }}
            >
              {t('service.stop')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                actions.start(service.id);
              }}
            >
              {t('service.start')}
            </button>
          )}
          {active && (
            <button
              type="button"
              onClick={() => {
                actions.restart(service.id);
              }}
            >
              {t('service.restart')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              actions.edit(service.id);
            }}
          >
            {t('service.edit')}
          </button>
          {removing ? (
            <button
              type="button"
              className="action danger"
              onClick={() => {
                actions.remove(service.id);
              }}
            >
              {t('service.remove-confirm')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setRemoving(true);
              }}
            >
              {t('service.remove')}
            </button>
          )}
        </div>
      </div>
      {logs}
    </section>
  );
}

/** One row of the editor's variables. */
export interface VariableRow {
  readonly name: string;
  readonly value: string;
  readonly secret: boolean;
  /** A stored secret: an empty field keeps it. */
  readonly kept: boolean;
}

/** What the editor's fields hold, as typed. */
export interface ServiceForm {
  readonly id?: string;
  readonly name: string;
  readonly command: string;
  readonly cwd: string;
  readonly projectKey: string;
  readonly start: 'startup' | 'manual';
  readonly port: string;
  readonly health: ServiceView['health']['kind'];
  readonly pattern: string;
  readonly check: string;
  readonly wait: 'none' | 'port' | 'output';
  readonly waitPort: string;
  readonly waitService: string;
  readonly waitPattern: string;
  readonly variables: readonly VariableRow[];
}

export function emptyForm(): ServiceForm {
  return {
    name: '',
    command: '',
    cwd: '',
    projectKey: '',
    start: 'manual',
    port: '',
    health: 'process',
    pattern: '',
    check: '',
    wait: 'none',
    waitPort: '',
    waitService: '',
    waitPattern: '',
    variables: [],
  };
}

export function formOf(service: ServiceView): ServiceForm {
  const { health, waitFor } = service;
  return {
    id: service.id,
    name: service.name,
    command: service.command,
    cwd: service.cwd ?? '',
    projectKey: service.projectKey ?? '',
    start: service.start,
    port: service.port !== undefined ? String(service.port) : '',
    health: health.kind,
    pattern: health.kind === 'output' ? health.pattern : '',
    check: health.kind === 'command' ? health.command : '',
    wait: waitFor?.kind ?? 'none',
    waitPort: waitFor?.kind === 'port' ? String(waitFor.port) : '',
    waitService: waitFor?.kind === 'output' ? waitFor.service : '',
    waitPattern: waitFor?.kind === 'output' ? waitFor.pattern : '',
    variables: service.variables.map((v) => ({
      name: v.name,
      value: v.value ?? '',
      secret: v.secret === true,
      kept: v.secret === true,
    })),
  };
}

/** A number as typed; what is not one is sent as it is, for the check to name. */
function portOf(text: string): number | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : Number(trimmed);
}

/** The draft to save: a secret's value only when one was typed. */
export function formDraft(form: ServiceForm): ServiceDraftView {
  const port = portOf(form.port);
  const health: ServiceView['health'] =
    form.health === 'output'
      ? { kind: 'output', pattern: form.pattern }
      : form.health === 'command'
        ? { kind: 'command', command: form.check.trim() }
        : { kind: form.health };
  const waitFor: ServiceView['waitFor'] =
    form.wait === 'port'
      ? { kind: 'port', port: portOf(form.waitPort) ?? Number.NaN }
      : form.wait === 'output'
        ? { kind: 'output', service: form.waitService, pattern: form.waitPattern }
        : undefined;
  return {
    ...(form.id !== undefined ? { id: form.id } : {}),
    name: form.name.trim(),
    command: form.command.trim(),
    ...(form.cwd.trim() !== '' ? { cwd: form.cwd.trim() } : {}),
    start: form.start,
    health,
    ...(port !== undefined ? { port } : {}),
    ...(waitFor !== undefined ? { waitFor } : {}),
    ...(form.projectKey !== '' ? { projectKey: form.projectKey } : {}),
    variables: form.variables
      .filter((v) => v.name.trim() !== '')
      .map((v) => {
        const name = v.name.trim();
        if (!v.secret) return { name, value: v.value };
        return v.value !== '' ? { name, value: v.value, secret: true } : { name, secret: true };
      }),
  };
}

function Problems({
  problems,
  field,
  t,
}: {
  readonly problems: readonly ServiceProblemView[];
  readonly field: string;
  readonly t: Translate;
}) {
  const mine = problems.filter((p) => p.field === field);
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((p, i) => (
        <p key={i} className="problem" role="alert">
          <MessageText message={p.message} t={t} />
        </p>
      ))}
    </>
  );
}

export function ServiceEditor({
  services,
  projects,
  editing,
  initial,
  t,
  problems,
  error,
  onSave,
  onClose,
}: {
  readonly services: readonly ServiceView[];
  readonly projects: readonly string[];
  /** The service being changed; none for a new one. */
  readonly editing: ServiceView | undefined;
  /** The fields to start from, such as an agent's proposal. */
  readonly initial?: ServiceForm;
  readonly t: Translate;
  readonly problems: readonly ServiceProblemView[];
  readonly error?: Message;
  readonly onSave: (draft: ServiceDraftView) => void;
  readonly onClose: () => void;
}) {
  const [form, setForm] = useState<ServiceForm>(
    initial ?? (editing ? formOf(editing) : emptyForm()),
  );
  const set = (patch: Partial<ServiceForm>) => {
    setForm({ ...form, ...patch });
  };
  const setVariable = (index: number, patch: Partial<VariableRow>) => {
    set({ variables: form.variables.map((v, i) => (i === index ? { ...v, ...patch } : v)) });
  };
  const others = services.filter((s) => s.id !== editing?.id);
  return (
    <div className="overlay" role="presentation">
      <form
        className="dialog service-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t(editing ? 'services.edit-heading' : 'services.new-heading')}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(formDraft(form));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <h2>{t(editing ? 'services.edit-heading' : 'services.new-heading')}</h2>
        <label>
          {t('service.name')}
          <input
            value={form.name}
            onChange={(e) => {
              set({ name: e.target.value });
            }}
          />
        </label>
        <Problems problems={problems} field="name" t={t} />
        <label>
          {t('service.command')}
          <input
            value={form.command}
            onChange={(e) => {
              set({ command: e.target.value });
            }}
          />
        </label>
        <Problems problems={problems} field="command" t={t} />
        <label>
          {t('service.project')}
          <select
            value={form.projectKey}
            onChange={(e) => {
              set({ projectKey: e.target.value });
            }}
          >
            <option value="">{t('service.global')}</option>
            {projects.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <Problems problems={problems} field="project" t={t} />
        <label>
          {t('service.cwd')}
          <input
            value={form.cwd}
            placeholder={t('service.cwd-default')}
            onChange={(e) => {
              set({ cwd: e.target.value });
            }}
          />
        </label>
        <label>
          {t('service.start-mode')}
          <select
            value={form.start}
            onChange={(e) => {
              set({ start: e.target.value === 'startup' ? 'startup' : 'manual' });
            }}
          >
            <option value="manual">{t('service.start-manual')}</option>
            <option value="startup">{t('service.start-startup')}</option>
          </select>
        </label>
        <label>
          {t('service.port')}
          <input
            inputMode="numeric"
            value={form.port}
            onChange={(e) => {
              set({ port: e.target.value });
            }}
          />
        </label>
        <Problems problems={problems} field="port" t={t} />
        <label>
          {t('service.health')}
          <select
            value={form.health}
            onChange={(e) => {
              const kind = e.target.value;
              if (kind === 'process' || kind === 'port' || kind === 'output' || kind === 'command')
                set({ health: kind });
            }}
          >
            <option value="process">{t('service.health-process')}</option>
            <option value="port">{t('service.health-port')}</option>
            <option value="output">{t('service.health-output')}</option>
            <option value="command">{t('service.health-command')}</option>
          </select>
        </label>
        {form.health === 'output' && (
          <label>
            {t('service.pattern')}
            <input
              value={form.pattern}
              onChange={(e) => {
                set({ pattern: e.target.value });
              }}
            />
          </label>
        )}
        {form.health === 'command' && (
          <label>
            {t('service.check')}
            <input
              value={form.check}
              onChange={(e) => {
                set({ check: e.target.value });
              }}
            />
          </label>
        )}
        <Problems problems={problems} field="health" t={t} />
        <label>
          {t('service.wait')}
          <select
            value={form.wait}
            onChange={(e) => {
              const kind = e.target.value;
              if (kind === 'none' || kind === 'port' || kind === 'output') set({ wait: kind });
            }}
          >
            <option value="none">{t('service.wait-none')}</option>
            <option value="port">{t('service.wait-port')}</option>
            <option value="output">{t('service.wait-output')}</option>
          </select>
        </label>
        {form.wait === 'port' && (
          <label>
            {t('service.port')}
            <input
              inputMode="numeric"
              value={form.waitPort}
              onChange={(e) => {
                set({ waitPort: e.target.value });
              }}
            />
          </label>
        )}
        {form.wait === 'output' && (
          <>
            <label>
              {t('service.wait-service')}
              <select
                value={form.waitService}
                onChange={(e) => {
                  set({ waitService: e.target.value });
                }}
              >
                <option value="" />
                {others.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('service.pattern')}
              <input
                value={form.waitPattern}
                onChange={(e) => {
                  set({ waitPattern: e.target.value });
                }}
              />
            </label>
          </>
        )}
        <Problems problems={problems} field="wait" t={t} />
        <fieldset>
          <legend>{t('service.variables')}</legend>
          {form.variables.map((v, i) => (
            <div key={i} className="variable-row">
              <input
                aria-label={t('service.variable-name')}
                value={v.name}
                onChange={(e) => {
                  setVariable(i, { name: e.target.value });
                }}
              />
              <input
                aria-label={t('service.variable-value')}
                type={v.secret ? 'password' : 'text'}
                autoComplete="off"
                value={v.value}
                placeholder={v.kept ? t('service.secret-kept') : ''}
                onChange={(e) => {
                  setVariable(i, { value: e.target.value });
                }}
              />
              <label>
                <input
                  type="checkbox"
                  checked={v.secret}
                  onChange={(e) => {
                    setVariable(i, { secret: e.target.checked, kept: false, value: '' });
                  }}
                />{' '}
                {t('service.secret')}
              </label>
              <button
                type="button"
                onClick={() => {
                  set({ variables: form.variables.filter((_, j) => j !== i) });
                }}
              >
                {t('templates.remove')}
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              set({
                variables: [...form.variables, { name: '', value: '', secret: false, kept: false }],
              });
            }}
          >
            {t('service.add-variable')}
          </button>
        </fieldset>
        <Problems problems={problems} field="variables" t={t} />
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
