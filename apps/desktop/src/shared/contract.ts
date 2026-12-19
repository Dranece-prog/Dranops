// The one contract between the main process and the window. Both sides import
// these types; the preload script only forwards the channels listed here.

import type {
  Appearance,
  DropEdge,
  Language,
  LayoutNode,
  SecretKind,
  SessionStatus,
  SetupCheck,
  TicketSourceKind,
  TrackerService,
} from '@dranops/core';

import type { MessageKey } from './i18n.js';

/** A text the window translates: a key and its values. */
export interface Message {
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface ProjectView {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** `host` or `wsl:<distro>`. */
  readonly environment: string;
  readonly path: string;
  /** The terminals opened together for its instances, if it has a set. */
  readonly terminals?: readonly LaunchTerminalView[];
}

/** One of a project's launch terminals. */
export interface LaunchTerminalView {
  readonly name: string;
  readonly command: string;
  readonly waitFor?:
    | { readonly kind: 'port'; readonly port: number }
    | { readonly kind: 'output'; readonly service: string; readonly pattern: string };
}

export interface TicketView {
  readonly id: string;
  readonly title: string;
  readonly state: 'open' | 'closed';
  readonly projectKeys: readonly string[];
  readonly source: TicketSourceKind;
  readonly labels: readonly string[];
  readonly assignees: readonly string[];
  /** A GitHub milestone: the ticket's cycle. */
  readonly milestone?: string;
  readonly url?: string;
  /** Where its workflow stands: triage, analysis, plan, execution, review or done. */
  readonly stage?: string;
  /** What its instances cost, at API prices, in US dollars. */
  readonly costUsd?: number;
  /** From GitHub, Linear or Asana, but no project reads it there any more. */
  readonly detached?: true;
}

/** The GitHub side of a project's tickets: when they were read, and how it went. */
export interface TicketSyncView {
  readonly projectKey: string;
  /** The GitHub repository; for Linear the team key, for Asana the project. */
  readonly repo: string;
  /** Set for a Linear or Asana link; absent for GitHub. */
  readonly source?: TrackerService;
  /** Undefined until a sync worked. */
  readonly syncedAt?: string;
  /** Why the last attempt failed; cleared by one that works. */
  readonly failure?: { readonly at: string; readonly reason: string };
  /** The GitHub login, for `assignee:@me`. */
  readonly login?: string;
}

/** What a ticket is tied to, read on request (git runs for it). */
export interface TicketDetail {
  readonly id: string;
  readonly branches: readonly {
    readonly project: string;
    readonly name: string;
    readonly local: boolean;
    readonly remote: boolean;
  }[];
  readonly pullRequests: readonly {
    readonly project: string;
    readonly number: number;
    readonly title: string;
    readonly state: 'open' | 'closed' | 'merged';
    readonly draft: boolean;
    readonly branch: string;
    /** False when its branch is not in the repository (a fork's, or deleted). */
    readonly branchKnown: boolean;
    readonly url: string;
  }[];
  readonly instances: readonly {
    readonly id: string;
    readonly state: string;
    readonly folders: readonly {
      readonly project: string;
      readonly path: string;
      readonly worktree: boolean;
      readonly branch?: string;
    }[];
  }[];
  /** Projects whose repository git could not read. */
  readonly unreadable: readonly string[];
  /** Projects not read because their distribution is stopped. */
  readonly stopped: readonly { readonly project: string; readonly distro: string }[];
}

/** One instance, or one session Dranops did not start. */
export interface InstanceView {
  /** Stable across passes: the instance id, else the session id. */
  readonly key: string;
  readonly sessionId: string;
  readonly instanceId?: string;
  readonly title?: string;
  readonly projectKey?: string;
  readonly ticketId?: string;
  readonly branch?: string;
  readonly status: SessionStatus;
  /** The tool asked about, the background tasks, the failure. */
  readonly detail?: string;
  /** The ports its background tasks listen on, that answer from Windows. */
  readonly ports?: readonly number[];
  readonly since?: string;
  readonly costUsd?: number;
  readonly contextPercent?: number;
  readonly lastAnswer?: string;
  readonly lastAnswerAt?: string;
  readonly cwd?: string;
  /** `host` or `wsl:<distro>`. */
  readonly environment: string;
  /** Where its shells open: its main folder, on its project's side. */
  readonly place?: { readonly environment: string; readonly path: string };
  /** The workflow it follows, if any. */
  readonly workflow?: WorkflowView;
  /** A session that coordinates or supports: it reads and proposes, and never changes a file. */
  readonly role?: 'orchestrator' | 'master' | 'support';
  /** What a master groups, and where each of its children stands. */
  readonly feature?: FeatureView;
  /** A support session's request. */
  readonly support?: SupportView;
  /** An instance made from a session started outside Dranops. */
  readonly adopted?: true;
  /** Its session runs and the window showing it can be brought to the front. */
  readonly focusable?: true;
}

/** A support request, as a support session's detail shows it. */
export interface SupportView {
  readonly channel: 'chat' | 'ticket' | 'phone' | 'email';
  readonly summary: string;
  readonly ticket?: string;
  readonly target: string;
  /** The servers its SSH terminals connect to. */
  readonly servers: readonly string[];
  /** Where its SSH terminals run: `host` or `wsl:<distro>`. */
  readonly sshSide: string;
}

export interface FeatureChildView {
  readonly key: string;
  readonly ticketId?: string;
  /** needs-you, working, idle, done or archived. */
  readonly standing: string;
  /** Why it needs the user: permission, question, interrupted, blocked, gate or stopped. */
  readonly why?: string;
  /** The step at its gate, or stopped. */
  readonly step?: string;
}

export interface FeatureView {
  readonly name: string;
  readonly tickets: readonly string[];
  /** needs-you, working, idle or done. */
  readonly status: string;
  readonly children: readonly FeatureChildView[];
  /** The master's cost and its children's, at API prices, in US dollars. */
  readonly costUsd?: number;
}

export interface WorkflowStepView {
  readonly id: string;
  readonly kind: string;
  readonly mode: 'auto' | 'human';
  /** pending, running, waiting, done, skipped or failed. */
  readonly state: string;
  readonly model?: string;
  /** Who chose its mode: template, user, analysis, agent or engine. */
  readonly modeBy: string;
  readonly runs: number;
  readonly title?: string;
  /** Its last report. */
  readonly summary?: string;
  /** What its next run works from. */
  readonly feedback?: string;
  /** What its runs cost so far, in US dollars. */
  readonly costUsd?: number;
}

export interface WorkflowView {
  readonly template?: { readonly id: string; readonly name: string; readonly version: number };
  /** triage, analysis, plan, execution, review or done. */
  readonly stage: string;
  /** What the engine does next: run, gate, wait, stopped or finished. */
  readonly next: string;
  readonly steps: readonly WorkflowStepView[];
  /** Reviews suggested for the change: security, performance or dead-code. */
  readonly suggestions?: readonly {
    readonly review: string;
    readonly reason: string;
    readonly followed: boolean;
  }[];
}

/** A step of a template, as the editor and the dispatch card show it. */
export interface TemplateStepView {
  readonly id: string;
  readonly kind: string;
  readonly mode: 'auto' | 'human';
  readonly model?: string;
  readonly agent?: string;
  readonly title?: string;
  readonly prompt?: string;
}

export interface TemplateView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly projectId?: string;
  readonly version: number;
  /** Shipped with Dranops: an edit saves a new template. */
  readonly shipped: boolean;
  readonly steps: readonly TemplateStepView[];
}

/** A template as the editor sends it; the main process adds each step's permissions. */
export interface TemplateDraft {
  /** Absent: a new template. */
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly projectId?: string;
  readonly steps: readonly TemplateStepView[];
}

export interface QuotaView {
  readonly window: 'five-hour' | 'seven-day';
  /** Undefined once the window has reset since the reading. */
  readonly used?: number;
  readonly resetsAt?: string;
  readonly expired: boolean;
  /** When the figure was read. */
  readonly at: string;
}

/** A reminder or a meeting the user wrote in the journal. */
export interface JournalEntryView {
  readonly id: string;
  readonly day: string;
  readonly kind: 'reminder' | 'meeting';
  readonly text: string;
  readonly done: boolean;
}

/** An instance as the journal names it; its key opens it when it is still listed. */
export interface JournalInstanceView {
  readonly label: string;
  readonly key?: string;
}

/** The journal of a day: what was done, and for today what waits. */
export interface JournalView {
  readonly day: string;
  readonly today: string;
  readonly done: readonly (JournalInstanceView & {
    readonly reports: readonly { readonly step: string; readonly outcome: string }[];
    readonly gates: readonly { readonly step: string; readonly decision: string }[];
    readonly notes: readonly string[];
    readonly costUsd?: number;
  })[];
  readonly waiting?: {
    readonly proposals: number;
    readonly gates: readonly (JournalInstanceView & { readonly step: string })[];
    readonly needsYou: readonly JournalInstanceView[];
    readonly reminders: readonly JournalEntryView[];
  };
  readonly entries: readonly JournalEntryView[];
}

/** What sessions cost, at API prices, in US dollars, by the user's days. */
export interface CostDaysView {
  readonly today: number;
  readonly yesterday: number;
  /** Today and the six days before. */
  readonly week: number;
}

/** Everything the window shows, pushed by the main process after each pass. */
/** A proposal from an agent, waiting for the user. */
export interface CardView {
  readonly id: string;
  readonly kind: 'dispatch' | 'agent' | 'sync' | 'workflow' | 'service' | 'command';
  readonly createdAt: string;
  /** The instance that proposed it, as the list shows it. */
  readonly from?: string;
  /** Its key in the list, when it is listed. */
  readonly fromKey?: string;
  /** Set when a session that coordinates proposed it; what a master proposes starts as its child. */
  readonly fromRole?: 'orchestrator' | 'master' | 'support';
  readonly reason: string;
  /** The tool's arguments, as the agent gave them. */
  readonly proposal: Readonly<Record<string, string | readonly string[]>>;
}

/** The folder support sessions are cloned from, as the settings name it. */
export interface SupportTemplateView {
  readonly path: string;
  /** `host` or `wsl:<distro>`. */
  readonly side: string;
  readonly prepare?: string;
}

/** A note an agent or the user wrote on a ticket or an instance. */
export interface NoteView {
  readonly id: string;
  readonly at: string;
  readonly author: 'agent' | 'user';
  readonly text: string;
  /** The instance it was written on, when it is listed. */
  readonly instanceKey?: string;
  /** Its ticket, when it is a known one. */
  readonly ticketId?: string;
}

export interface Overview {
  readonly now: string;
  readonly language: Language;
  /** Set when support sessions work in a clone of a template. */
  readonly supportTemplate?: SupportTemplateView;
  readonly demo: boolean;
  /** Translated text is marked, for the test that finds text bypassing `t()`. */
  readonly pseudo: boolean;
  readonly projects: readonly ProjectView[];
  readonly tickets: readonly TicketView[];
  /** One per project linked to GitHub. */
  readonly ticketSyncs: readonly TicketSyncView[];
  /** The filter each ticket list was left with: by project key, `*` for all projects. */
  readonly ticketFilters: Readonly<Record<string, string>>;
  /** The effort levels the agent CLI takes, least first. */
  readonly efforts: readonly string[];
  /** Needs you first, oldest wait first. */
  readonly instances: readonly InstanceView[];
  readonly quotas: readonly QuotaView[];
  /** Set once a cost was recorded. */
  readonly costs?: CostDaysView;
  /** How often the quotas are probed when nothing newer reports them; never when absent. */
  readonly quotaProbeMinutes?: number;
  /** How the app looks; the defaults when absent. */
  readonly appearance?: Appearance;
  /** Set once the user asked the welcome not to show again. */
  readonly welcomeDismissed?: boolean;
  /** Proposals from agents waiting for the user, oldest first. */
  readonly cards: readonly CardView[];
  /** Workflow templates: the shipped ones, then the user's. */
  readonly templates: readonly TemplateView[];
  /** The models a step can run on, cheapest first. */
  readonly models: readonly string[];
  /** Things the user should know about the overview itself (a stopped distribution). */
  readonly notes: readonly Message[];
  /** The notes written on tickets and instances that are shown, newest first. */
  readonly written: readonly NoteView[];
  /** The user's services, global ones first. */
  readonly services: readonly ServiceView[];
  /** Set when the last pass failed: the figures shown are the previous ones. */
  readonly error?: Message;
}

/** What a terminal printed so far, to draw it again when its view opens. */
export interface TerminalReplay {
  readonly text: string;
  /** Output batches numbered up to this one are in the text; later ones come as events. */
  readonly seq: number;
  /** The size its output was drawn for. */
  readonly cols: number;
  readonly rows: number;
  /** Set once the program has ended. */
  readonly exitCode?: number;
}

/** The terminals of one instance, as arranged by the user. */
export interface InstanceTerminals {
  /** Set while the app holds the instance's session terminal. */
  readonly session?: {
    readonly terminalId: string;
    readonly running: boolean;
    /** The agent showed its prompt: typing goes straight to it. */
    readonly ready: boolean;
  };
  readonly shells: readonly {
    readonly id: string;
    readonly terminalId: string;
    /** A launch terminal's name, or an SSH terminal's server. */
    readonly name?: string;
    /** For an SSH terminal: the server it connects to. */
    readonly ssh?: string;
    /** The folder the shell is in. */
    readonly cwd: string;
    readonly running: boolean;
    /** What it showed before the app restarted; its new console starts on a clear screen. */
    readonly previous?: string;
  }[];
  /** `session` or a shell's id. */
  readonly active: string;
  /**
   * Terminals shown beside the tabs: panes "tabs", shell ids, and
   * "instance:<id>" for another instance's session. Absent when the tabs are alone.
   */
  readonly tree?: LayoutNode;
  /** Its terminals shown in windows of their own: `session`, or shells by id. */
  readonly detached?: readonly string[];
}

/** A session started from the window that is not an instance yet (or failed before). */
export interface LaunchView {
  readonly instanceId: string;
  readonly terminalId: string;
  readonly running: boolean;
  /** The ticket or project it was started on. */
  readonly label: string;
  /** What the card asked for: the card opens again with it after a refusal. */
  readonly choice: LaunchChoice;
}

/**
 * The key a view's window is kept under, in place of an instance's: its pane
 * is `journal`, or `ticket:<id>`.
 */
export const VIEW_WINDOW_KEY = 'view';

export interface WorkspaceView {
  /** By instance key. */
  readonly instances: Readonly<Record<string, InstanceTerminals>>;
  /** The views in windows of their own: `journal`, `ticket:<id>`. */
  readonly views?: readonly string[];
  readonly launches: readonly LaunchView[];
}

/** What the user chose to start a session with: all optional. */
export interface LaunchChoice {
  readonly project?: string;
  readonly ticket?: string;
  readonly prompt?: string;
  /** The job: full (the default), analyse, implement, test or review. */
  readonly scope?: string;
  readonly effort?: string;
  readonly model?: string;
  readonly agent?: string;
  /** The branch to create or join; none lets the preflight choose. */
  readonly branch?: string;
  /** Stay on the current branch. */
  readonly noBranch?: boolean;
  /** On a ticket, start without the project manager. */
  readonly noManager?: boolean;
  /** Projects beyond the ticket's, and projects of the ticket to leave out. */
  readonly addProjects?: readonly string[];
  readonly withoutProjects?: readonly string[];
  /** The workflow template to follow, by id; with a ticket only. */
  readonly workflow?: string;
  /** Steps whose mode the user changed on the card: `step=auto|human`. */
  readonly modes?: readonly string[];
  /** Steps whose model the user changed on the card: `step=model`. */
  readonly stepModels?: readonly string[];
  /** The master whose child this start is. */
  readonly master?: string;
  /** A session that coordinates or supports, instead of an instance that works. */
  readonly role?: 'orchestrator' | 'master' | 'support';
  /** A master's feature, and the tickets it groups. */
  readonly feature?: string;
  readonly tickets?: readonly string[];
  /** A support request, as its form fills it; the command line checks it. */
  readonly support?: {
    readonly channel: string;
    readonly summary: string;
    readonly ticket?: string;
    readonly target: string;
    readonly servers: readonly string[];
    readonly sshSide: string;
  };
}

/** Where a start would put each project, and on which branch. */
export type BranchPlanView =
  | { readonly mode: 'create'; readonly name: string; readonly from: string }
  | { readonly mode: 'join'; readonly name: string; readonly remoteOnly: boolean }
  | { readonly mode: 'detached'; readonly from: string }
  | { readonly mode: 'stay' };

/** What a start would do, as `dranops start --dry-run --json` says it. */
export interface StartPreviewView {
  readonly environment: string;
  readonly scope: string;
  readonly projects: readonly {
    readonly key: string;
    readonly path: string;
    readonly worktree: boolean;
    readonly plan: BranchPlanView;
    readonly current?: string;
    /** The ticket's branches worth joining. */
    readonly suggestions?: readonly string[];
  }[];
  /** Projects on another side: one more instance each. */
  readonly leftOut: readonly string[];
  /** A stopped distribution, not started to look. */
  readonly stopped?: string;
  /** The agent the session would run as. */
  readonly agent?: string;
  readonly warnings: readonly string[];
  readonly blockers: readonly string[];
}

/** An agent definition, as the command line read it. */
export interface AgentView {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools?: readonly string[];
  readonly model?: string;
  /** For an agent of a part of a project: the part's folder. */
  readonly folder?: string;
  readonly file: string;
}

/** The user's agents, or a project's. */
export interface AgentPlaceView {
  readonly label: string;
  /** The project's key; absent for the user's agents. */
  readonly project?: string;
  /** Why its agents cannot be read now (a stopped distribution). */
  readonly unreadable?: string;
  readonly agents: readonly AgentView[];
  /** Files the agent CLI skips, and why. */
  readonly skipped: readonly { readonly file: string; readonly reason: string }[];
}

/** An agent worth creating; nothing is created until the user says so. */
export interface AgentProposalView {
  readonly project?: string;
  /** `project`: a project has no agent; `skill`: a skill agent is missing; `role`: a role's. */
  readonly reason: 'project' | 'skill' | 'role';
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools?: readonly string[];
  readonly model?: string;
  readonly folder?: string;
}

export interface AgentsView {
  readonly places: readonly AgentPlaceView[];
  readonly proposals: readonly AgentProposalView[];
}

/** A definition to create or change, as the window sends it. */
export interface AgentDraft {
  readonly name: string;
  /** Absent: the user's agents. */
  readonly project?: string;
  readonly folder?: string;
  readonly description?: string;
  readonly prompt?: string;
  readonly tools?: readonly string[];
  readonly model?: string;
  /** Create the proposal of that name as it was proposed. */
  readonly proposed?: true;
}

export type LifecycleAction = 'sleep' | 'archive' | 'forget';

/** The answer to an action: done, or why not. */
export type Outcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: Message;
      /** Refused only because it would lose uncommitted work: asking again with force does it. */
      readonly force?: true;
    };

/** A secret the filter masked: its kind and line, never the secret. */
export interface MaskedView {
  readonly kind: SecretKind;
  readonly line: number;
}

/** A command the user ran from a support session's card, as its panel shows it. */
export interface RunView {
  readonly card: string;
  /** Undefined for a command run in the session's own folder. */
  readonly server?: string;
  readonly command: string;
  readonly writes: boolean;
  /** Set once its result went to the session. */
  readonly sent?: {
    readonly exitCode: number;
    readonly masked: readonly MaskedView[];
    readonly filtered: boolean;
  };
}

/** The answer to a send: what the filter masked, or why nothing was sent. */
export type SendOutcome =
  | { readonly ok: true; readonly masked: readonly MaskedView[]; readonly filtered: boolean }
  | { readonly ok: false; readonly error: Message };

/** A service's definition as the window shows it: secret variables by name only. */
export interface ServiceView {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly cwd?: string;
  readonly start: 'startup' | 'manual';
  readonly health:
    | { readonly kind: 'process' }
    | { readonly kind: 'port' }
    | { readonly kind: 'output'; readonly pattern: string }
    | { readonly kind: 'command'; readonly command: string };
  readonly port?: number;
  readonly waitFor?:
    | { readonly kind: 'port'; readonly port: number }
    | { readonly kind: 'output'; readonly service: string; readonly pattern: string };
  readonly projectKey?: string;
  /** Where it runs: `host` or `wsl:<distro>`. */
  readonly side: string;
  readonly variables: readonly {
    readonly name: string;
    readonly value?: string;
    readonly secret?: true;
  }[];
  /** Its project was removed: it cannot start. */
  readonly projectMissing?: true;
}

/** Where a service stands now, and how healthy it is. */
export interface ServiceRunView {
  readonly id: string;
  readonly state: 'waiting' | 'running' | 'stopped' | 'exited';
  /** The terminal of its last run, to read its output. */
  readonly terminalId?: string;
  /** Since when it waits, or runs, or ended. */
  readonly since?: string;
  readonly health: 'stopped' | 'starting' | 'healthy' | 'failing';
  /** Why it fails. */
  readonly reason?: Message;
}

/** A definition from the editor: a secret's value only when it is given or changed. */
export interface ServiceDraftView {
  readonly id?: string;
  readonly name: string;
  readonly command: string;
  readonly cwd?: string;
  readonly start: 'startup' | 'manual';
  readonly health: ServiceView['health'];
  readonly port?: number;
  readonly waitFor?: ServiceView['waitFor'];
  readonly projectKey?: string;
  readonly variables: readonly {
    readonly name: string;
    readonly value?: string;
    readonly secret?: boolean;
  }[];
}

/** What is wrong with a draft, by field. */
export interface ServiceProblemView {
  readonly field: string;
  readonly message: Message;
}

/** Calls from the window, answered by the main process. */
export interface Invokes {
  'overview:get': { args: []; result: Overview };
  /** Which instance the window displays (undefined: none), for "seen" and notifications. */
  'instance:show': { args: [key: string | undefined]; result: undefined };
  'instance:open-terminal': { args: [key: string]; result: Outcome };
  /** Makes an instance of a session started outside Dranops, on a ticket or none. */
  'session:adopt': { args: [key: string, ticketId: string | undefined]; result: Outcome };
  /** Brings the window showing a session to the front. */
  'session:focus': { args: [key: string]; result: Outcome };
  /** The key of the instance waiting the longest for the user, if any. */
  'instance:longest-wait': { args: []; result: string | undefined };
  'settings:language': { args: [language: Language]; result: Outcome };
  /** Sets the support template through the command line, which checks it; undefined clears it. */
  'settings:support-template': {
    args: [template: SupportTemplateView | undefined];
    result: Outcome;
  };
  /** The journal of a day, today when none is given. */
  'journal:get': { args: [day: string | undefined]; result: JournalView };
  'journal:add': {
    args: [kind: 'reminder' | 'meeting', text: string, day: string];
    result: Outcome;
  };
  'journal:tick': { args: [id: string]; result: Outcome };
  /** Reads the plan quotas with one short run of the agent CLI, through the command line. */
  'quotas:probe': { args: []; result: Outcome };
  /** The setup check, run by the command line (`doctor --json`). */
  'setup:check': {
    args: [];
    result:
      | { readonly ok: true; readonly checks: readonly SetupCheck[] }
      | { readonly ok: false; readonly error: Message };
  };
  'settings:appearance': { args: [appearance: Appearance]; result: Outcome };
  /** Asks for a colour scheme file and keeps its colours for the terminals. */
  'settings:import-scheme': { args: []; result: Outcome };
  'settings:welcome-dismissed': { args: []; result: Outcome };
  /** How often the quotas are read; never when undefined. Through the command line. */
  'settings:quota-probe': { args: [minutes: number | undefined]; result: Outcome };
  /** Asks for a folder and adds it as a project, through the command line. */
  'project:add': { args: []; result: Outcome };
  'workspace:get': { args: []; result: WorkspaceView };
  /** Remembers a ticket list's filter: `*` or a project key. */
  'tickets:filter': { args: [scope: string, text: string]; result: Outcome };
  /** Reads GitHub again for one project, or all linked ones: the only call that does. */
  'tickets:sync': { args: [projectKey: string | undefined]; result: Outcome };
  /** The user's and each project's agent definitions, and those worth creating. */
  'agents:get': {
    args: [];
    result:
      | { readonly ok: true; readonly view: AgentsView }
      | { readonly ok: false; readonly error: Message };
  };
  /** Creates a definition, never over an existing one. */
  'agents:create': { args: [draft: AgentDraft]; result: Outcome };
  /** Changes the fields given of a definition. */
  'agents:edit': { args: [draft: AgentDraft]; result: Outcome };
  /** The user's decision on an agent's proposal, and what was done, for the agent. */
  'card:decide': {
    args: [id: string, state: 'approved' | 'rejected', outcome?: string];
    result: Outcome;
  };
  /** Fetches origin into a project's repository: asked for, never done by a check. */
  'project:fetch': { args: [projectKey: string]; result: Outcome };
  'ticket:detail': {
    args: [id: string];
    result:
      | { readonly ok: true; readonly detail: TicketDetail }
      | { readonly ok: false; readonly error: Message };
  };
  /** The system clipboard, through the main process: the window has no access of its own. */
  'clipboard:read': { args: []; result: string };
  'clipboard:write': { args: [text: string]; result: undefined };
  /** Starts a session in a terminal of the window, as `dranops start`. */
  'instance:launch': {
    args: [choice: LaunchChoice];
    result:
      { readonly ok: true; readonly key: string } | { readonly ok: false; readonly error: Message };
  };
  /** What a start with these choices would do; changes nothing. */
  'launch:preview': {
    args: [choice: LaunchChoice];
    result:
      | { readonly ok: true; readonly preview: StartPreviewView }
      | { readonly ok: false; readonly error: Message };
  };
  'instance:resume': { args: [key: string]; result: Outcome };
  /** Runs an instance's workflow from where it is, in its session terminal. */
  'workflow:run': { args: [key: string]; result: Outcome };
  /** The user's decision at a step's gate; the next step starts when one is to run. */
  'workflow:gate': {
    args: [key: string, stepId: string, decision: 'approve' | 'rework', comment?: string];
    result: Outcome;
  };
  'workflow:mode': { args: [key: string, stepId: string, mode: 'auto' | 'human']; result: Outcome };
  'workflow:model': { args: [key: string, stepId: string, model: string]; result: Outcome };
  'workflow:skip': { args: [key: string, stepId: string]; result: Outcome };
  /** Adds a suggested review before the delivery. */
  'workflow:add-review': { args: [key: string, review: string]; result: Outcome };
  /** Saves an instance's workflow, as it is now, as a new template. */
  'workflow:save-template': { args: [key: string, name: string]; result: Outcome };
  /** Saves a template from the editor: a new one, or a new version of the user's. */
  'templates:save': {
    args: [draft: TemplateDraft];
    result:
      { readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: Message };
  };
  /** Stops the session the window runs for this instance. */
  'instance:stop-session': { args: [key: string]; result: undefined };
  'instance:lifecycle': {
    args: [key: string, action: LifecycleAction, force?: boolean];
    result: Outcome;
  };
  'shell:open': { args: [key: string]; result: Outcome };
  /** Opens an SSH terminal to one of a support request's servers. */
  'shell:open-ssh': { args: [key: string, server: string]; result: Outcome };
  'shell:close': { args: [key: string, shellId: string]; result: undefined };
  /** Types a command card's command in its server's SSH terminal: the user's click. */
  'command:run': { args: [cardId: string]; result: Outcome };
  /** Sends a run's output and exit code to its session, filtered unless the user turned it off. */
  'command:send': { args: [cardId: string, filtered: boolean]; result: SendOutcome };
  /** Sends text the user selected in an SSH terminal to its session. */
  'command:send-text': {
    /** No server: the selection comes from a local terminal of the session. */
    args: [key: string, server: string | undefined, text: string, filtered: boolean];
    result: SendOutcome;
  };
  /** The commands run from a session's cards. */
  'command:runs': { args: [key: string]; result: readonly RunView[] };
  /** Shows a tab: `session` or a shell's id. */
  'layout:show': { args: [key: string, tab: string]; result: undefined };
  /** Shows a terminal (a shell's id, or "instance:<id>") on an edge of a pane. */
  'layout:place': {
    args: [key: string, pane: string, target: string, edge: DropEdge];
    result: undefined;
  };
  /** Shows a terminal of an instance (`session` or a shell's id) in a window of its own. */
  'window:detach': { args: [key: string, pane: string]; result: undefined };
  /** Closes that window: the terminal is shown in the main window again. */
  'window:bring-back': { args: [key: string, pane: string]; result: undefined };
  /** From a window of its own: shows an instance in the main window. */
  'window:show-instance': { args: [key: string]; result: undefined };
  /** Puts a placed terminal back among the tabs, or out of view. */
  'layout:unplace': { args: [key: string, pane: string]; result: undefined };
  /** Moves a handle of the tree: the split at `path`, between child `index` and the next. */
  'layout:resize': {
    args: [key: string, path: number[], index: number, delta: number];
    result: undefined;
  };
  'launch:dismiss': { args: [instanceId: string]; result: undefined };
  /** What a terminal printed so far; undefined when it is not open. */
  'terminal:attach': { args: [id: string]; result: TerminalReplay | undefined };
  /** Where each service stands now. */
  'services:get': { args: []; result: readonly ServiceRunView[] };
  'service:start': { args: [id: string]; result: Outcome };
  /** Stops a service, or its wait. */
  'service:stop': { args: [id: string]; result: undefined };
  'service:restart': { args: [id: string]; result: Outcome };
  /** Saves a definition from the editor: a new one, or the one with its id. */
  'service:save': {
    args: [draft: ServiceDraftView];
    result:
      | { readonly ok: true; readonly id: string }
      | { readonly ok: false; readonly problems: readonly ServiceProblemView[] }
      | { readonly ok: false; readonly error: Message };
  };
  /** Saves a project's launch terminals in place of its set; none removes it. */
  'project:terminals': {
    args: [projectKey: string, terminals: readonly LaunchTerminalView[]];
    result:
      | { readonly ok: true }
      | {
          readonly ok: false;
          readonly problems: readonly { readonly index: number; readonly message: Message }[];
        }
      | { readonly ok: false; readonly error: Message };
  };
  /** Opens the launch terminals of an instance's project in its shells. */
  'instance:launch-terminals': { args: [key: string]; result: Outcome };
  /** Stops a service if it runs, then removes it and its secrets. */
  'service:remove': { args: [id: string]; result: Outcome };
  /** Keys and pasted text, as the terminal encodes them. */
  'terminal:write': { args: [id: string, data: string]; result: undefined };
  'terminal:resize': { args: [id: string, cols: number, rows: number]; result: undefined };
}

/** Messages from the main process to the window. */
export interface Events {
  'overview:update': Overview;
  /** Display this instance (a notification or the shortcut asked for it). */
  'instance:focus': string;
  'terminal:data': { readonly id: string; readonly data: string; readonly seq: number };
  'terminal:exit': { readonly id: string; readonly code: number };
  'workspace:update': WorkspaceView;
  /** Something the user should know about their terminals (a session that never got ready). */
  'workspace:notice': Message;
  'services:update': readonly ServiceRunView[];
}

export type InvokeChannel = keyof Invokes;
export type EventChannel = keyof Events;

/** Every channel, so the preload script forwards these and nothing else. */
export const INVOKE_CHANNELS = [
  'overview:get',
  'instance:show',
  'instance:open-terminal',
  'session:adopt',
  'session:focus',
  'instance:longest-wait',
  'settings:language',
  'settings:support-template',
  'quotas:probe',
  'setup:check',
  'settings:appearance',
  'settings:import-scheme',
  'settings:welcome-dismissed',
  'settings:quota-probe',
  'project:add',
  'journal:get',
  'journal:add',
  'journal:tick',
  'terminal:attach',
  'terminal:write',
  'terminal:resize',
  'workspace:get',
  'tickets:filter',
  'tickets:sync',
  'project:fetch',
  'agents:get',
  'agents:create',
  'agents:edit',
  'card:decide',
  'ticket:detail',
  'clipboard:read',
  'clipboard:write',
  'instance:launch',
  'instance:resume',
  'workflow:run',
  'workflow:gate',
  'workflow:mode',
  'workflow:model',
  'workflow:skip',
  'workflow:add-review',
  'workflow:save-template',
  'templates:save',
  'instance:stop-session',
  'instance:lifecycle',
  'shell:open',
  'shell:open-ssh',
  'shell:close',
  'command:run',
  'command:send',
  'command:send-text',
  'command:runs',
  'layout:show',
  'layout:place',
  'layout:unplace',
  'layout:resize',
  'window:detach',
  'window:bring-back',
  'window:show-instance',
  'launch:dismiss',
  'launch:preview',
  'services:get',
  'service:start',
  'service:stop',
  'service:restart',
  'service:save',
  'service:remove',
  'project:terminals',
  'instance:launch-terminals',
] as const satisfies readonly InvokeChannel[];

export const EVENT_CHANNELS = [
  'overview:update',
  'instance:focus',
  'terminal:data',
  'terminal:exit',
  'workspace:update',
  'workspace:notice',
  'services:update',
] as const satisfies readonly EventChannel[];

/** What the preload script exposes to the window as `window.dranops`. */
export interface DesktopApi {
  invoke<K extends InvokeChannel>(
    channel: K,
    ...args: Invokes[K]['args']
  ): Promise<Invokes[K]['result']>;
  /** Returns the function that stops listening. */
  on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void;
  /** Where a file dropped on the window lives; empty when it is not a file on disk. */
  pathForFile(file: File): string;
}
