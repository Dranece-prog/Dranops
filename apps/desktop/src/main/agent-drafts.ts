// Agent definitions between the window and the command line: what the window
// may ask for, the commands that do it, and the lists the command line prints.
// The window is not trusted: anything else is dropped.

import type {
  AgentDraft,
  AgentPlaceView,
  AgentProposalView,
  AgentsView,
} from '../shared/contract.js';

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

const texts = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const kept = v.map(text).filter((s): s is string => s !== undefined);
  return kept.length > 0 ? kept : undefined;
};

const drop = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** A draft from the window; undefined without a name. */
export function cleanDraft(raw: unknown): AgentDraft | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const v = raw as Record<string, unknown>;
  const name = text(v.name);
  if (name === undefined) return undefined;
  return {
    name,
    ...drop({
      project: text(v.project),
      folder: text(v.folder),
      description: text(v.description),
      prompt: text(v.prompt),
      tools: texts(v.tools),
      model: text(v.model),
      proposed: v.proposed === true ? true : undefined,
    }),
  };
}

/** The options for the fields given; free texts are attached, so a leading dash stays text. */
function fieldArgs(draft: AgentDraft): string[] {
  const option = (name: string, value: string | undefined) =>
    value !== undefined ? [name, value] : [];
  const attached = (name: string, value: string | undefined) =>
    value !== undefined ? [`${name}=${value}`] : [];
  return [
    ...option('--project', draft.project),
    ...option('--folder', draft.folder),
    ...attached('--description', draft.description),
    ...attached('--prompt', draft.prompt),
    ...option('--tools', draft.tools?.join(',')),
    ...option('--model', draft.model),
  ];
}

export function createArgs(draft: AgentDraft): string[] {
  if (draft.proposed === true) {
    return [
      'agent',
      'create',
      draft.name,
      '--proposed',
      ...(draft.project !== undefined ? ['--project', draft.project] : []),
    ];
  }
  return ['agent', 'create', draft.name, ...fieldArgs(draft)];
}

export function editArgs(draft: AgentDraft): string[] {
  return ['agent', 'edit', draft.name, ...fieldArgs(draft)];
}

const isText = (v: unknown): v is string => typeof v === 'string';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const optional = (v: unknown, check: (x: unknown) => boolean) => v === undefined || check(v);
const isTexts = (v: unknown) => Array.isArray(v) && v.every(isText);

function isDefinition(v: unknown): boolean {
  return (
    isRecord(v) &&
    isText(v.name) &&
    isText(v.description) &&
    isText(v.prompt) &&
    optional(v.tools, isTexts) &&
    optional(v.model, isText) &&
    optional(v.folder, isText)
  );
}

function isPlace(v: unknown): v is AgentPlaceView {
  return (
    isRecord(v) &&
    isText(v.label) &&
    optional(v.project, isText) &&
    optional(v.unreadable, isText) &&
    Array.isArray(v.agents) &&
    v.agents.every((a) => isDefinition(a) && isRecord(a) && isText(a.file)) &&
    Array.isArray(v.skipped) &&
    v.skipped.every((s) => isRecord(s) && isText(s.file) && isText(s.reason))
  );
}

function isProposal(v: unknown): v is AgentProposalView {
  return (
    isDefinition(v) &&
    isRecord(v) &&
    (v.reason === 'project' || v.reason === 'skill' || v.reason === 'role') &&
    optional(v.project, isText)
  );
}

/** The JSON of `agent list --json` and `agent proposals --json`; undefined when unexpected. */
export function parseAgents(listJson: string, proposalsJson: string): AgentsView | undefined {
  try {
    const list: unknown = JSON.parse(listJson);
    const proposals: unknown = JSON.parse(proposalsJson);
    if (!isRecord(list) || !Array.isArray(list.places) || !list.places.every(isPlace)) {
      return undefined;
    }
    if (!Array.isArray(proposals) || !proposals.every(isProposal)) return undefined;
    return { places: list.places, proposals };
  } catch {
    return undefined;
  }
}
