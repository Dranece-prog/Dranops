// The agents window: the user's agents and each project's, the files the agent
// CLI skips, and the agents worth creating. A proposal is created only after the
// user has read it in the form and clicked Create.

import { useState } from 'react';

import type { AgentDraft, AgentProposalView, AgentsView, AgentView } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { Data } from './views.js';

/** The agents window's state: what it shows, and the form it opened with. */
export interface AgentsWindow {
  readonly view?: AgentsView;
  readonly opening?: { mode: 'create'; draft: AgentDraft };
}

/**
 * The window once a read of the agents ends: filled when still open. A read
 * that ends after the user closed it (one follows each save) leaves it closed.
 */
export function withAgentsView(
  before: AgentsWindow | undefined,
  view: AgentsView,
): AgentsWindow | undefined {
  return before ? { ...before, view } : undefined;
}

/** The form's fields for a definition, a proposal, or nothing yet. */
export function draftOf(
  agent: AgentView | AgentProposalView,
  project: string | undefined = 'project' in agent ? agent.project : undefined,
): AgentDraft {
  return {
    name: agent.name,
    ...(project !== undefined ? { project } : {}),
    ...(agent.folder !== undefined ? { folder: agent.folder } : {}),
    description: agent.description,
    prompt: agent.prompt,
    ...(agent.tools !== undefined && agent.tools.length > 0 ? { tools: agent.tools } : {}),
    ...(agent.model !== undefined ? { model: agent.model } : {}),
  };
}

type Mode = 'create' | 'edit';

export function AgentForm({
  initial,
  mode,
  projects,
  t,
  onSave,
  onCancel,
}: {
  readonly initial: AgentDraft;
  readonly mode: Mode;
  /** Project keys, for where a new agent goes. */
  readonly projects: readonly string[];
  readonly t: Translate;
  readonly onSave: (draft: AgentDraft) => void;
  readonly onCancel: () => void;
}) {
  const [draft, setDraft] = useState<AgentDraft>(initial);
  const [tools, setTools] = useState((initial.tools ?? []).join(', '));
  const set = (field: keyof AgentDraft, value: string) => {
    setDraft((before) => {
      const others = Object.entries(before).filter(([key]) => key !== field);
      const next = Object.fromEntries(value === '' ? others : [...others, [field, value]]);
      return next as unknown as AgentDraft;
    });
  };
  const editing = mode === 'edit';
  return (
    <form
      className="agent-form"
      onSubmit={(event) => {
        event.preventDefault();
        const list = tools
          .split(',')
          .map((x) => x.trim())
          .filter((x) => x !== '');
        onSave({ ...draft, ...(list.length > 0 ? { tools: list } : {}) });
      }}
    >
      <label>
        {t('agents.where')}
        <select
          aria-label={t('agents.where')}
          value={draft.project ?? ''}
          disabled={editing}
          onChange={(event) => {
            set('project', event.target.value);
          }}
        >
          <option value="">{t('agents.where-user')}</option>
          {projects.map((key) => (
            <option key={key} value={key} data-data="">
              {key}
            </option>
          ))}
        </select>
      </label>
      {draft.project !== undefined && !editing && (
        <label>
          {t('agents.folder')}
          <input
            aria-label={t('agents.folder')}
            value={draft.folder ?? ''}
            onChange={(event) => {
              set('folder', event.target.value);
            }}
          />
        </label>
      )}
      <label>
        {t('agents.name')}
        <input
          aria-label={t('agents.name')}
          value={draft.name}
          disabled={editing}
          required
          onChange={(event) => {
            setDraft((before) => ({ ...before, name: event.target.value }));
          }}
        />
      </label>
      <label>
        {t('agents.description')}
        <input
          aria-label={t('agents.description')}
          value={draft.description ?? ''}
          required
          onChange={(event) => {
            set('description', event.target.value);
          }}
        />
      </label>
      <label>
        {t('agents.prompt')}
        <textarea
          aria-label={t('agents.prompt')}
          data-data=""
          rows={6}
          value={draft.prompt ?? ''}
          required
          onChange={(event) => {
            set('prompt', event.target.value);
          }}
        />
      </label>
      <label>
        {t('agents.tools')}
        <input
          aria-label={t('agents.tools')}
          value={tools}
          onChange={(event) => {
            setTools(event.target.value);
          }}
        />
      </label>
      <label>
        {t('agents.model')}
        <input
          aria-label={t('agents.model')}
          value={draft.model ?? ''}
          onChange={(event) => {
            set('model', event.target.value);
          }}
        />
      </label>
      <div className="dialog-actions">
        <button type="button" className="action" onClick={onCancel}>
          {t('agents.cancel')}
        </button>
        <button type="submit" className="action primary">
          {editing ? t('agents.save') : t('agents.create')}
        </button>
      </div>
    </form>
  );
}

function AgentRow({
  agent,
  t,
  onChange,
}: {
  readonly agent: AgentView;
  readonly t: Translate;
  readonly onChange: () => void;
}) {
  return (
    <li title={agent.file}>
      <strong>
        <Data>{agent.name}</Data>
      </strong>{' '}
      <span className="muted">
        <Data>{agent.description}</Data>
      </span>
      {agent.folder !== undefined && (
        <span className="tag">{t('agents.part', { folder: agent.folder })}</span>
      )}
      {agent.model !== undefined && (
        <span className="tag">
          <Data>{agent.model}</Data>
        </span>
      )}{' '}
      <button type="button" className="link" onClick={onChange}>
        {t('agents.change')}
      </button>
    </li>
  );
}

export function AgentsDialog({
  view,
  projects,
  t,
  onSave,
  onClose,
  opening,
}: {
  readonly view: AgentsView | undefined;
  readonly projects: readonly string[];
  readonly t: Translate;
  /** Creates or changes a definition; resolves true when it was saved. */
  readonly onSave: (mode: Mode, draft: AgentDraft) => Promise<boolean> | undefined;
  readonly onClose: () => void;
  /** A form to open with, such as an agent's proposal to review. */
  readonly opening?: { mode: Mode; draft: AgentDraft };
}) {
  const [editing, setEditing] = useState<{ mode: Mode; draft: AgentDraft } | undefined>(opening);
  const save = (draft: AgentDraft) => {
    if (!editing) return;
    void onSave(editing.mode, draft)?.then((saved) => {
      if (saved) setEditing(undefined);
    });
  };
  return (
    <div className="overlay" role="presentation">
      <div
        className="dialog agents"
        role="dialog"
        aria-modal="true"
        aria-label={t('agents.heading')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            if (editing) setEditing(undefined);
            else onClose();
          }
        }}
      >
        <h2>{t('agents.heading')}</h2>
        {editing ? (
          <AgentForm
            // A new form for each agent it opens with: its fields start from it.
            key={`${editing.mode} ${editing.draft.project ?? ''} ${editing.draft.name}`}
            initial={editing.draft}
            mode={editing.mode}
            projects={projects}
            t={t}
            onSave={save}
            onCancel={() => {
              setEditing(undefined);
            }}
          />
        ) : view === undefined ? (
          <p className="muted">{t('agents.loading')}</p>
        ) : (
          <>
            {view.places.map((place) => (
              <section key={place.label} className="agent-place">
                <h3>
                  {place.project === undefined ? t('agents.user') : <Data>{place.label}</Data>}
                </h3>
                {place.unreadable !== undefined ? (
                  <p className="muted">
                    <Data>{place.unreadable}</Data>
                  </p>
                ) : place.agents.length === 0 && place.skipped.length === 0 ? (
                  <p className="muted">{t('agents.none')}</p>
                ) : (
                  <ul className="agent-list">
                    {place.agents.map((agent) => (
                      <AgentRow
                        key={agent.file}
                        agent={agent}
                        t={t}
                        onChange={() => {
                          setEditing({ mode: 'edit', draft: draftOf(agent, place.project) });
                        }}
                      />
                    ))}
                    {place.skipped.map((s) => (
                      <li key={s.file} className="skipped">
                        <Data>{s.file}</Data> {t('agents.skipped', { reason: s.reason })}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
            {view.proposals.length > 0 && (
              <section className="agent-place">
                <h3>{t('agents.proposed')}</h3>
                <p className="muted">{t('agents.proposed-hint')}</p>
                <ul className="proposals">
                  {view.proposals.map((p) => (
                    <li key={`${p.project ?? ''} ${p.name}`}>
                      <strong>
                        <Data>{p.name}</Data>
                      </strong>{' '}
                      <span className="tag">
                        {p.project !== undefined ? (
                          <Data>{p.project}</Data>
                        ) : p.reason === 'role' ? (
                          t('agents.reason-role')
                        ) : (
                          t('agents.reason-skill')
                        )}
                      </span>{' '}
                      <span className="muted">
                        <Data>{p.description}</Data>
                      </span>{' '}
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          setEditing({ mode: 'create', draft: draftOf(p) });
                        }}
                      >
                        {t('agents.review')}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {!editing && (
          <div className="dialog-actions">
            <button
              type="button"
              className="action"
              onClick={() => {
                setEditing({ mode: 'create', draft: { name: '' } });
              }}
            >
              {t('agents.new')}
            </button>
            <button type="button" className="action primary" onClick={onClose}>
              {t('agents.close')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
