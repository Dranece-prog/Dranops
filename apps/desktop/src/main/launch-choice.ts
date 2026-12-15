// The choices of the launch card, as the window sends them and as the command
// line takes them. The window is not trusted: anything else is dropped.

import { isEffortLevel } from '@dranops/agent-claude';
import {
  formatEnvironment,
  isJobScope,
  isStepMode,
  parseEnvironment,
  type SupportTemplate,
} from '@dranops/core';

import type { LaunchChoice, StartPreviewView, SupportTemplateView } from '../shared/contract.js';

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

const texts = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const kept = v.map(text).filter((s): s is string => s !== undefined);
  return kept.length > 0 ? kept : undefined;
};

/** `step=value` pairs: a step's name, and a mode (or any model name). */
const stepPairs = (v: unknown, mode: boolean): string[] | undefined =>
  texts(v)?.filter((pair) => {
    const at = pair.indexOf('=');
    const value = pair.slice(at + 1);
    return at > 0 && value !== '' && (!mode || isStepMode(value));
  });

const nonEmpty = (list: string[] | undefined) =>
  list !== undefined && list.length > 0 ? list : undefined;

/** A support request's fields, as texts: the command line checks them. */
function supportRequest(raw: unknown): LaunchChoice['support'] {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const v = raw as Record<string, unknown>;
  const ticket = text(v.ticket);
  return {
    channel: text(v.channel) ?? '',
    summary: text(v.summary) ?? '',
    ...(ticket !== undefined ? { ticket } : {}),
    target: text(v.target) ?? '',
    servers: texts(v.servers) ?? [],
    sshSide: text(v.sshSide) ?? 'host',
  };
}

const ROLES = new Set(['orchestrator', 'master', 'support']);

export function cleanChoice(raw: unknown): LaunchChoice {
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const scope = text(v.scope);
  const effort = text(v.effort);
  const fields = {
    project: text(v.project),
    ticket: text(v.ticket),
    prompt: text(v.prompt),
    scope: scope !== undefined && isJobScope(scope) ? scope : undefined,
    effort: effort !== undefined && isEffortLevel(effort) ? effort : undefined,
    model: text(v.model),
    agent: text(v.agent),
    branch: text(v.branch),
    noBranch: v.noBranch === true ? true : undefined,
    noManager: v.noManager === true ? true : undefined,
    addProjects: texts(v.addProjects),
    withoutProjects: texts(v.withoutProjects),
    workflow: text(v.workflow),
    modes: nonEmpty(stepPairs(v.modes, true)),
    stepModels: nonEmpty(stepPairs(v.stepModels, false)),
    master: text(v.master),
    role:
      typeof v.role === 'string' && ROLES.has(v.role)
        ? (v.role as NonNullable<LaunchChoice['role']>)
        : undefined,
    feature: text(v.feature),
    tickets: texts(v.tickets),
    support: v.role === 'support' ? supportRequest(v.support) : undefined,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** The options of `dranops start` for a choice (the full chain is the default scope). */
export function startArgs(choice: LaunchChoice): string[] {
  const option = (name: string, value: string | undefined) =>
    value !== undefined ? [name, value] : [];
  // Neither a project nor a ticket: a session of its own, in a neutral folder.
  const free =
    choice.project === undefined &&
    choice.ticket === undefined &&
    (choice.addProjects ?? []).length === 0;
  return [
    ...(free ? ['--free'] : []),
    ...option('--project', choice.project),
    ...option('--ticket', choice.ticket),
    ...option('--branch', choice.branch),
    ...(choice.noBranch === true ? ['--no-branch'] : []),
    ...option('--scope', choice.scope === 'full' ? undefined : choice.scope),
    ...option('--effort', choice.effort),
    ...option('--model', choice.model),
    ...option('--agent', choice.agent),
    ...(choice.noManager === true ? ['--no-manager'] : []),
    ...(choice.addProjects ?? []).flatMap((p) => ['--add-project', p]),
    ...(choice.withoutProjects ?? []).flatMap((p) => ['--without-project', p]),
    ...option('--workflow', choice.workflow),
    ...(choice.modes ?? []).flatMap((m) => ['--mode', m]),
    ...(choice.stepModels ?? []).flatMap((m) => ['--step-model', m]),
    ...option('--master', choice.master),
    ...option('--prompt', choice.prompt),
  ];
}

/** The command that starts a choice, with the id the app gave it. */
export function commandArgs(id: string, choice: LaunchChoice): string[] {
  const option = (name: string, value: string | undefined) =>
    value !== undefined ? [name, value] : [];
  const tuning = [...option('--model', choice.model), ...option('--effort', choice.effort)];
  switch (choice.role) {
    case 'orchestrator':
      return ['orchestrator', '--id', id, ...tuning];
    case 'master':
      return [
        'master',
        'start',
        choice.feature ?? '',
        ...(choice.tickets ?? []).flatMap((t) => ['--ticket', t]),
        '--id',
        id,
        ...tuning,
      ];
    case 'support': {
      const r = choice.support;
      return [
        'support',
        'start',
        `--channel`,
        r?.channel ?? '',
        `--summary=${r?.summary ?? ''}`,
        ...(r?.ticket !== undefined ? [`--ticket=${r.ticket}`] : []),
        `--target=${r?.target ?? ''}`,
        ...(r?.servers ?? []).map((s) => `--server=${s}`),
        '--ssh-side',
        r?.sshSide ?? 'host',
        '--id',
        id,
        ...tuning,
      ];
    }
    default:
      return ['start', '--id', id, ...startArgs(choice)];
  }
}

const isText = (v: unknown): v is string => typeof v === 'string';
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);

function isPlan(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  switch (p.mode) {
    case 'create':
      return isText(p.name) && isText(p.from);
    case 'join':
      return isText(p.name) && typeof p.remoteOnly === 'boolean';
    case 'detached':
      return isText(p.from);
    case 'stay':
      return true;
    default:
      return false;
  }
}

/** Reads what `dranops start --dry-run --json` printed; undefined for anything else. */
export function parsePreview(out: string): StartPreviewView | undefined {
  let value: unknown;
  try {
    value = JSON.parse(out);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const projectsOk =
    Array.isArray(v.projects) &&
    v.projects.every((p: unknown) => {
      if (typeof p !== 'object' || p === null) return false;
      const r = p as Record<string, unknown>;
      return (
        isText(r.key) &&
        isText(r.path) &&
        typeof r.worktree === 'boolean' &&
        isPlan(r.plan) &&
        (r.current === undefined || isText(r.current)) &&
        (r.suggestions === undefined || isTexts(r.suggestions))
      );
    });
  const ok =
    isText(v.environment) &&
    isText(v.scope) &&
    projectsOk &&
    isTexts(v.leftOut) &&
    (v.stopped === undefined || isText(v.stopped)) &&
    (v.agent === undefined || isText(v.agent)) &&
    isTexts(v.warnings) &&
    isTexts(v.blockers);
  return ok ? (v as unknown as StartPreviewView) : undefined;
}

/**
 * The command line that sets the support template, from what the window sent;
 * undefined clears it. Undefined for anything that is no template: the
 * command line checks the folder itself.
 */
export function templateArgs(raw: unknown): string[] | undefined {
  if (raw === undefined) return ['config', 'support-template', '--clear'];
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { path, side, prepare } = raw as Record<string, unknown>;
  if (typeof path !== 'string' || typeof side !== 'string') return undefined;
  const folder = path.trim();
  const environment = parseEnvironment(side);
  // A path starting with "-" would be read as an option.
  if (folder === '' || folder.startsWith('-') || environment === undefined) return undefined;
  const command = typeof prepare === 'string' ? prepare.trim() : '';
  return [
    'config',
    'support-template',
    folder,
    '--environment',
    formatEnvironment(environment),
    ...(command !== '' ? [`--prepare=${command}`] : []),
  ];
}

/** The support template as the window shows it; nothing when none is set. */
export function supportTemplateView(template: SupportTemplate | undefined): {
  supportTemplate?: SupportTemplateView;
} {
  if (template === undefined) return {};
  return {
    supportTemplate: {
      path: template.path,
      side: formatEnvironment(template.environment),
      ...(template.prepare !== undefined ? { prepare: template.prepare } : {}),
    },
  };
}
