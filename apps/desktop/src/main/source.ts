// Where the overview comes from: the user's real data, or the demo's script.

import type {
  Appearance,
  Card,
  CardState,
  Journal,
  JournalEntry,
  Language,
  LaunchSet,
  Note,
  Result,
  Service,
  Workflow,
  WorkflowTemplate,
} from '@dranops/core';

import type {
  AgentDraft,
  AgentsView,
  InstanceView,
  LaunchChoice,
  Message,
  Outcome,
  Overview,
  StartPreviewView,
  TicketDetail,
} from '../shared/contract.js';
import type { ServiceProject } from './service-views.js';

/** One pass of the overview, before the window-only fields are added. */
export type Snapshot = Omit<Overview, 'demo' | 'pseudo' | 'error'>;

export interface Source {
  readonly demo: boolean;
  collect(): Promise<Snapshot>;
  /** Marks these sessions as seen now. */
  markSeen(sessionIds: readonly string[]): Promise<void>;
  setLanguage(language: Language): Promise<Outcome>;
  setAppearance(appearance: Appearance): Promise<Outcome>;
  /** The welcome is not shown again. */
  dismissWelcome(): Promise<Outcome>;
  openTerminal(instance: InstanceView): Promise<Outcome>;
  /** Makes an instance of a session started outside Dranops, on a ticket or none. */
  adoptSession(sessionId: string, ticketId: string | undefined): Promise<Outcome>;
  /** Brings the window showing a session to the front, where the system allows it. */
  focusSession(sessionId: string): Promise<Outcome>;
  /** Remembers the filter of a ticket list: `*` or a project key. */
  setTicketFilter(scope: string, text: string): Promise<Outcome>;
  /** Reads GitHub again for a project, or for all linked ones. */
  syncTickets(projectKey: string | undefined): Promise<Outcome>;
  /** The user's and each project's agent definitions, and those worth creating. */
  listAgents(): Promise<{ ok: true; view: AgentsView } | { ok: false; error: Message }>;
  createAgent(draft: AgentDraft): Promise<Outcome>;
  editAgent(draft: AgentDraft): Promise<Outcome>;
  /** Fetches origin into the project's repository, on its side. */
  fetchOrigin(projectKey: string): Promise<Outcome>;
  ticketDetail(
    id: string,
  ): Promise<{ ok: true; detail: TicketDetail } | { ok: false; error: Message }>;
  /** What a start with these choices would do; changes nothing. */
  previewStart(
    choice: LaunchChoice,
  ): Promise<{ ok: true; preview: StartPreviewView } | { ok: false; error: Message }>;
  /** Tickets as the command line lists them: a project's or all, with a filter. */
  listTickets(
    projectKey: string | undefined,
    filter: string | undefined,
  ): Promise<{ ok: true; tickets: unknown } | { ok: false; error: Message }>;
  /** Proposals from agents, waiting or decided. */
  cards(): Promise<readonly Card[]>;
  addCard(card: Card): Promise<Outcome>;
  decideCard(id: string, state: Exclude<CardState, 'waiting'>, outcome?: string): Promise<Outcome>;
  notes(): Promise<readonly Note[]>;
  addNote(note: Note): Promise<Outcome>;
  /** Notes that reached their session, marked so that none is typed twice. */
  markNotesDelivered(ids: readonly string[], at: string): Promise<Outcome>;
  /** The workflows instances follow. */
  workflows(): Promise<readonly Workflow[]>;
  /** The user's workflow templates. */
  templates(): Promise<readonly WorkflowTemplate[]>;
  /** The user's service definitions. */
  services(): Promise<readonly Service[]>;
  /** Changes the stored service definitions in one write. */
  writeServices(apply: (items: readonly Service[]) => Service[]): Promise<Outcome>;
  /** Changes the projects' launch terminals in one write. */
  writeLaunchSets(apply: (items: readonly LaunchSet[]) => LaunchSet[]): Promise<Outcome>;
  /** The projects services may belong to. */
  serviceProjects(): Promise<readonly ServiceProject[]>;
  /** Adds a template, or replaces the one with its id. */
  saveTemplate(template: WorkflowTemplate): Promise<Outcome>;
  /** Changes an instance's workflow as stored now; the engine's refusal as is. */
  updateWorkflow(
    instanceId: string,
    apply: (workflow: Workflow) => Result<Workflow>,
  ): Promise<Result<Workflow>>;
  /** The journal of a day; `needsYou` names the instances whose session needs the user now. */
  journal(day: string, today: string, needsYou: readonly string[]): Promise<Journal>;
  /** Changes the user's journal entries; the refusal as is. */
  writeJournal(
    apply: (entries: readonly JournalEntry[]) => Result<JournalEntry[]>,
  ): Promise<Outcome>;
  /** Folders whose changes call for a pass at once (on this machine only). */
  readonly watched: readonly string[];
}
