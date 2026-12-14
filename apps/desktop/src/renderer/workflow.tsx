// Workflows in the window: the section of the launch card that picks a template
// and each step's mode and model, the panel of an instance that follows one
// (its gates, modes, models and next step), and the template editor.

import { useState } from 'react';

import type {
  InstanceView,
  LaunchChoice,
  Message,
  TemplateDraft,
  TemplateStepView,
  TemplateView,
  WorkflowStepView,
} from '../shared/contract.js';
import { formatCost } from '../shared/format.js';
import type { MessageKey, Translate } from '../shared/i18n.js';
import { omit } from './dispatch.js';
import { Data, MessageText } from './views.js';

/** The kinds of step, in the order the editor offers them. */
export const STEP_KINDS = [
  'analysis',
  'plan',
  'implementation',
  'unit-tests',
  'review',
  'security-review',
  'manual-test',
  'delivery',
  'custom',
] as const;

type Mode = 'auto' | 'human';

const kindLabel = (kind: string, t: Translate) => t(`step-kind.${kind}` as MessageKey);
const stateLabel = (state: string, t: Translate) => t(`step-state.${state}` as MessageKey);
const modeLabel = (mode: string, t: Translate) => t(`step-mode.${mode}` as MessageKey);
const stepName = (step: { id: string; kind: string; title?: string }, t: Translate) =>
  step.title ?? (step.id === step.kind ? kindLabel(step.kind, t) : step.id);

/** `step=value` pairs as a map. */
function pairMap(pairs: readonly string[] | undefined): Map<string, string> {
  return new Map(
    (pairs ?? []).map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), pair.slice(at + 1)] as const;
    }),
  );
}

export interface CardStep {
  readonly id: string;
  readonly kind: string;
  readonly mode: Mode;
  readonly model?: string;
  /** The user changed its mode or model on the card. */
  readonly changed: boolean;
}

/** The template's steps as the card shows them, with the user's changes. */
export function cardSteps(template: TemplateView, choice: LaunchChoice): CardStep[] {
  const modes = pairMap(choice.modes);
  const models = pairMap(choice.stepModels);
  return template.steps.map((step) => {
    const mode = modes.get(step.id);
    const model = models.get(step.id) ?? step.model;
    return {
      id: step.id,
      kind: step.kind,
      mode: mode === 'auto' || mode === 'human' ? mode : step.mode,
      ...(model !== undefined ? { model } : {}),
      changed: modes.has(step.id) || models.has(step.id),
    };
  });
}

/** The choice with a step's mode or model; a value equal to the template's is no change. */
export function withStepChoice(
  choice: LaunchChoice,
  template: TemplateView,
  stepId: string,
  field: 'mode' | 'model',
  value: string,
): LaunchChoice {
  const key = field === 'mode' ? 'modes' : 'stepModels';
  const step = template.steps.find((s) => s.id === stepId);
  const original = field === 'mode' ? step?.mode : step?.model;
  const kept = (choice[key] ?? []).filter((pair) => !pair.startsWith(`${stepId}=`));
  const pairs = value === original || value === '' ? kept : [...kept, `${stepId}=${value}`];
  const rest = omit(choice, key);
  return pairs.length > 0 ? { ...rest, [key]: pairs } : rest;
}

function ModeSelect({
  label,
  mode,
  disabled,
  t,
  onChange,
}: {
  readonly label: string;
  readonly mode: Mode;
  readonly disabled?: boolean;
  readonly t: Translate;
  readonly onChange: (mode: Mode) => void;
}) {
  return (
    <select
      aria-label={label}
      value={mode}
      disabled={disabled}
      onChange={(event) => {
        onChange(event.target.value === 'human' ? 'human' : 'auto');
      }}
    >
      <option value="auto">{modeLabel('auto', t)}</option>
      <option value="human">{modeLabel('human', t)}</option>
    </select>
  );
}

function ModelSelect({
  label,
  model,
  models,
  disabled,
  t,
  onChange,
}: {
  readonly label: string;
  readonly model: string | undefined;
  readonly models: readonly string[];
  readonly disabled?: boolean;
  readonly t: Translate;
  readonly onChange: (model: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={model ?? ''}
      disabled={disabled}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    >
      {model === undefined && <option value="">{t('launch.default')}</option>}
      {models.map((m) => (
        <option key={m} value={m} data-data="">
          {m}
        </option>
      ))}
    </select>
  );
}

/** The launch card's workflow section: a template, then each step's mode and model. */
export function WorkflowChoice({
  templates,
  models,
  choice,
  t,
  onChange,
  onEditTemplates,
}: {
  readonly templates: readonly TemplateView[];
  readonly models: readonly string[];
  readonly choice: LaunchChoice;
  readonly t: Translate;
  readonly onChange: (choice: LaunchChoice) => void;
  readonly onEditTemplates: () => void;
}) {
  const template = templates.find((tpl) => tpl.id === choice.workflow);
  return (
    <fieldset className="workflow-choice">
      <legend>{t('workflow.heading')}</legend>
      <label>
        {t('workflow.template')}
        <select
          aria-label={t('workflow.template')}
          value={choice.workflow ?? ''}
          onChange={(event) => {
            const id = event.target.value;
            const rest = omit(choice, 'workflow', 'modes', 'stepModels');
            onChange(id === '' ? rest : { ...rest, workflow: id });
          }}
        >
          <option value="">{t('workflow.none')}</option>
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id} data-data="">
              {tpl.name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="action" onClick={onEditTemplates}>
        {t('workflow.edit-templates')}
      </button>
      {template && (
        <table className="workflow-steps">
          <tbody>
            {cardSteps(template, choice).map((step) => (
              <tr key={step.id} className={step.changed ? 'changed' : undefined}>
                <td>
                  <Data>{stepName(step, t)}</Data>
                </td>
                <td>
                  <ModeSelect
                    label={t('workflow.mode-of', { step: step.id })}
                    mode={step.mode}
                    disabled={step.kind === 'manual-test'}
                    t={t}
                    onChange={(mode) => {
                      onChange(withStepChoice(choice, template, step.id, 'mode', mode));
                    }}
                  />
                </td>
                <td>
                  <ModelSelect
                    label={t('workflow.model-of', { step: step.id })}
                    model={step.model}
                    models={models}
                    t={t}
                    onChange={(model) => {
                      onChange(withStepChoice(choice, template, step.id, 'model', model));
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </fieldset>
  );
}

export interface WorkflowActions {
  readonly run: () => void;
  readonly gate: (stepId: string, decision: 'approve' | 'rework', comment?: string) => void;
  readonly mode: (stepId: string, mode: Mode) => void;
  readonly model: (stepId: string, model: string) => void;
  readonly skip: (stepId: string) => void;
  readonly saveAsTemplate: (name: string) => void;
  readonly addReview: (review: string) => void;
}

/** A step waiting for the user: approve it, or send it back with what to change. */
function Gate({
  step,
  t,
  onDecide,
}: {
  readonly step: WorkflowStepView;
  readonly t: Translate;
  readonly onDecide: WorkflowActions['gate'];
}) {
  const [comment, setComment] = useState('');
  return (
    <div className="gate">
      {step.modeBy === 'agent' && <p className="note">{t('workflow.by-agent')}</p>}
      <textarea
        aria-label={t('workflow.comment')}
        placeholder={t('workflow.comment')}
        rows={2}
        value={comment}
        onChange={(event) => {
          setComment(event.target.value);
        }}
      />
      <button
        type="button"
        className="action primary"
        onClick={() => {
          onDecide(step.id, 'approve');
        }}
      >
        {t('workflow.approve')}
      </button>
      <button
        type="button"
        className="action"
        disabled={comment.trim() === ''}
        title={comment.trim() === '' ? t('workflow.comment-needed') : undefined}
        onClick={() => {
          onDecide(step.id, 'rework', comment.trim());
          setComment('');
        }}
      >
        {t('workflow.rework')}
      </button>
    </div>
  );
}

const NEXT_NOTE = {
  finished: 'workflow.finished',
  stopped: 'workflow.stopped',
} as const;

/** The workflow of an instance: its steps, the gate waiting, and the next step to run. */
export function WorkflowPanel({
  instance,
  models,
  sessionRunning,
  t,
  actions,
}: {
  readonly instance: InstanceView;
  readonly models: readonly string[];
  /** Its session terminal is open: a step may be running there. */
  readonly sessionRunning: boolean;
  readonly t: Translate;
  readonly actions: WorkflowActions;
}) {
  const [name, setName] = useState('');
  const workflow = instance.workflow;
  if (!workflow) return null;
  const note =
    workflow.next === 'finished' || workflow.next === 'stopped' ? workflow.next : undefined;
  return (
    <section className="workflow-panel" aria-label={t('workflow.heading')}>
      <h3>
        {t('workflow.heading')}
        {workflow.template && (
          <>
            {' — '}
            <Data>{workflow.template.name}</Data>
          </>
        )}
      </h3>
      <p>{t('workflow.stage', { stage: t(`ticket-stage.${workflow.stage}` as MessageKey) })}</p>
      <table className="workflow-steps">
        <tbody>
          {workflow.steps.map((step) => {
            const settled = step.state === 'done' || step.state === 'skipped';
            return (
              <tr key={step.id} className={`step-${step.state}`}>
                <td>
                  <Data>{stepName(step, t)}</Data>
                  {step.runs > 1 && (
                    <span className="runs"> {t('workflow.runs', { count: step.runs })}</span>
                  )}
                  {step.costUsd !== undefined && (
                    <span className="cost"> {formatCost(step.costUsd, t)}</span>
                  )}
                </td>
                <td>{stateLabel(step.state, t)}</td>
                <td>
                  <ModeSelect
                    label={t('workflow.mode-of', { step: step.id })}
                    mode={step.mode}
                    disabled={settled || step.state === 'running' || step.kind === 'manual-test'}
                    t={t}
                    onChange={(mode) => {
                      actions.mode(step.id, mode);
                    }}
                  />
                </td>
                <td>
                  <ModelSelect
                    label={t('workflow.model-of', { step: step.id })}
                    model={step.model}
                    models={models}
                    disabled={settled || step.state === 'running'}
                    t={t}
                    onChange={(model) => {
                      actions.model(step.id, model);
                    }}
                  />
                </td>
                <td>
                  {(step.state === 'pending' || step.state === 'failed') && (
                    <button
                      type="button"
                      className="action"
                      onClick={() => {
                        actions.skip(step.id);
                      }}
                    >
                      {t('workflow.skip')}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {workflow.steps
        .filter((s) => s.summary !== undefined || s.feedback !== undefined)
        .map((step) => (
          <p key={step.id} className="step-report">
            <strong>
              <Data>{stepName(step, t)}</Data>
            </strong>{' '}
            <Data>{step.feedback ?? step.summary}</Data>
          </p>
        ))}
      {(workflow.suggestions ?? [])
        .filter((s) => !s.followed)
        .map((s) => (
          <p key={s.review} className="suggestion">
            {t('workflow.suggested', { review: t(`review.${s.review}` as MessageKey) })}{' '}
            <Data>{s.reason}</Data>{' '}
            <button
              type="button"
              className="action"
              onClick={() => {
                actions.addReview(s.review);
              }}
            >
              {t('workflow.add-review')}
            </button>
          </p>
        ))}
      {workflow.steps
        .filter((s) => s.state === 'waiting')
        .map((step) => (
          <Gate key={step.id} step={step} t={t} onDecide={actions.gate} />
        ))}
      {note !== undefined && <p className="note">{t(NEXT_NOTE[note])}</p>}
      {(workflow.next === 'run' || workflow.next === 'gate') && !sessionRunning && (
        <button type="button" className="action primary" onClick={actions.run}>
          {t('workflow.run')}
        </button>
      )}
      <form
        className="save-template"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() !== '') actions.saveAsTemplate(name.trim());
          setName('');
        }}
      >
        <input
          aria-label={t('workflow.template-name')}
          placeholder={t('workflow.template-name')}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <button type="submit" className="action" disabled={name.trim() === ''}>
          {t('workflow.save-as')}
        </button>
      </form>
    </section>
  );
}

/** A template copied for editing; a shipped one loses its id, so saving makes a new one. */
export function draftOf(template: TemplateView): TemplateDraft {
  return {
    ...(template.shipped ? {} : { id: template.id }),
    name: template.name,
    ...(template.description !== undefined ? { description: template.description } : {}),
    ...(template.projectId !== undefined ? { projectId: template.projectId } : {}),
    steps: template.steps,
  };
}

/** Adds a step of this kind at the end, under a name no other step has. */
export function addStep(draft: TemplateDraft, kind: string): TemplateDraft {
  const taken = new Set(draft.steps.map((s) => s.id));
  let id = kind;
  for (let n = 2; taken.has(id); n++) id = `${kind}-${String(n)}`;
  const step: TemplateStepView = { id, kind, mode: kind === 'manual-test' ? 'human' : 'auto' };
  return { ...draft, steps: [...draft.steps, step] };
}

/** Moves a step up (-1) or down (+1); the same draft when it cannot move. */
export function moveStep(draft: TemplateDraft, index: number, delta: -1 | 1): TemplateDraft {
  const to = index + delta;
  const moving = draft.steps[index];
  const other = draft.steps[to];
  if (moving === undefined || other === undefined) return draft;
  const steps = [...draft.steps];
  steps[to] = moving;
  steps[index] = other;
  return { ...draft, steps };
}

export function removeStep(draft: TemplateDraft, index: number): TemplateDraft {
  return { ...draft, steps: draft.steps.filter((_, i) => i !== index) };
}

export function updateStep(
  draft: TemplateDraft,
  index: number,
  change: Partial<TemplateStepView>,
): TemplateDraft {
  return {
    ...draft,
    steps: draft.steps.map((s, i) => (i === index ? { ...s, ...change } : s)),
  };
}

const EMPTY: TemplateDraft = { name: '', steps: [] };

/** Edits the workflow templates: pick one or start a new one, change its steps, save. */
export function TemplateEditor({
  templates,
  models,
  t,
  onSave,
  onClose,
}: {
  readonly templates: readonly TemplateView[];
  readonly models: readonly string[];
  readonly t: Translate;
  readonly onSave: (
    draft: TemplateDraft,
  ) => Promise<{ ok: true; id: string } | { ok: false; error: Message }>;
  readonly onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | undefined>(templates[0]?.id);
  const original = templates.find((tpl) => tpl.id === picked);
  const [draft, setDraft] = useState<TemplateDraft>(original ? draftOf(original) : EMPTY);
  const [kind, setKind] = useState<string>('review');
  const [outcome, setOutcome] = useState<Message | 'saved' | undefined>();
  const pick = (id: string) => {
    const found = templates.find((tpl) => tpl.id === id);
    setPicked(found?.id);
    setDraft(found ? draftOf(found) : EMPTY);
    setOutcome(undefined);
  };
  return (
    <div className="overlay" role="presentation">
      <form
        className="dialog template-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t('templates.heading')}
        onSubmit={(event) => {
          event.preventDefault();
          void onSave(draft).then((result) => {
            if (!result.ok) {
              setOutcome(result.error);
              return;
            }
            setOutcome('saved');
            setPicked(result.id);
            setDraft({ ...draft, id: result.id });
          });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <h2>{t('templates.heading')}</h2>
        <label>
          {t('workflow.template')}
          <select
            aria-label={t('workflow.template')}
            value={picked ?? ''}
            onChange={(event) => {
              pick(event.target.value);
            }}
          >
            <option value="">{t('templates.new')}</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id} data-data="">
                {tpl.name}
              </option>
            ))}
          </select>
        </label>
        {original?.shipped === true && <p className="note">{t('templates.shipped')}</p>}
        {original !== undefined && !original.shipped && (
          <p className="note">{t('templates.version', { version: original.version })}</p>
        )}
        <label>
          {t('templates.name')}
          <input
            aria-label={t('templates.name')}
            value={draft.name}
            onChange={(event) => {
              setDraft({ ...draft, name: event.target.value });
            }}
          />
        </label>
        <label>
          {t('templates.description')}
          <input
            aria-label={t('templates.description')}
            value={draft.description ?? ''}
            onChange={(event) => {
              const description = event.target.value;
              const rest = { ...draft };
              delete (rest as { description?: string }).description;
              setDraft(description === '' ? rest : { ...rest, description });
            }}
          />
        </label>
        <table className="workflow-steps">
          <tbody>
            {draft.steps.map((step, index) => (
              <tr key={`${step.id}-${String(index)}`}>
                <td>
                  <input
                    aria-label={t('templates.step-name')}
                    value={step.id}
                    onChange={(event) => {
                      setDraft(updateStep(draft, index, { id: event.target.value.trim() }));
                    }}
                  />
                  <span className="kind"> {kindLabel(step.kind, t)}</span>
                  {step.kind === 'custom' && (
                    <>
                      <input
                        aria-label={t('templates.title')}
                        placeholder={t('templates.title')}
                        value={step.title ?? ''}
                        onChange={(event) => {
                          setDraft(updateStep(draft, index, { title: event.target.value }));
                        }}
                      />
                      <textarea
                        aria-label={t('templates.prompt')}
                        placeholder={t('templates.prompt')}
                        rows={2}
                        value={step.prompt ?? ''}
                        onChange={(event) => {
                          setDraft(updateStep(draft, index, { prompt: event.target.value }));
                        }}
                      />
                    </>
                  )}
                </td>
                <td>
                  <ModeSelect
                    label={t('workflow.mode-of', { step: step.id })}
                    mode={step.mode}
                    disabled={step.kind === 'manual-test'}
                    t={t}
                    onChange={(mode) => {
                      setDraft(updateStep(draft, index, { mode }));
                    }}
                  />
                </td>
                <td>
                  <ModelSelect
                    label={t('workflow.model-of', { step: step.id })}
                    model={step.model}
                    models={models}
                    t={t}
                    onChange={(model) => {
                      setDraft(updateStep(draft, index, { model }));
                    }}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="action"
                    aria-label={t('templates.up')}
                    disabled={index === 0}
                    onClick={() => {
                      setDraft(moveStep(draft, index, -1));
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="action"
                    aria-label={t('templates.down')}
                    disabled={index === draft.steps.length - 1}
                    onClick={() => {
                      setDraft(moveStep(draft, index, 1));
                    }}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="action"
                    onClick={() => {
                      setDraft(removeStep(draft, index));
                    }}
                  >
                    {t('templates.remove')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="add-step">
          <select
            aria-label={t('templates.kind')}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
            }}
          >
            {STEP_KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k, t)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="action"
            onClick={() => {
              setDraft(addStep(draft, kind));
            }}
          >
            {t('templates.add-step')}
          </button>
        </div>
        {outcome === 'saved' && <p className="note">{t('templates.saved')}</p>}
        {outcome !== undefined && outcome !== 'saved' && (
          <p className="error" role="alert">
            <MessageText message={outcome} t={t} />
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="action" onClick={onClose}>
            {t('templates.close')}
          </button>
          <button type="submit" className="action primary">
            {t('templates.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
