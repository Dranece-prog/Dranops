// The tools Dranops offers to agent sessions, through its tool server. Their
// names, descriptions and schemas are a contract with the agents: the catalog
// test fails when one changes. A tool that would act on the world only
// proposes: the proposal becomes a card the user approves or rejects.

import { JOB_SCOPES } from '../domain/scope.js';

export interface ToolProperty {
  readonly type: 'string' | 'array';
  readonly description: string;
  readonly enum?: readonly string[];
  /** For a list: its items are texts. */
  readonly items?: { readonly type: 'string' };
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  /**
   * `read` answers from what Dranops knows; `propose` makes a card; `note` and
   * `notify` record or tell; `workflow` reports on the step a session runs.
   */
  readonly kind: 'read' | 'propose' | 'note' | 'notify' | 'workflow';
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, ToolProperty>>;
    readonly required?: readonly string[];
    readonly additionalProperties: false;
  };
}

const NOT_RUNNING =
  'It needs the Dranops desktop app: when the app is closed, the tool answers that Dranops is not running; say so to the user instead of retrying.';

const CARD =
  'Nothing happens until the user approves it: the proposal becomes a card in Dranops, and its id comes back. Read the decision later with card_status.';

const text = (description: string, values?: readonly string[]): ToolProperty => ({
  type: 'string',
  description,
  ...(values !== undefined ? { enum: values } : {}),
});

const texts = (description: string): ToolProperty => ({
  type: 'array',
  description,
  items: { type: 'string' },
});

const tool = (
  name: string,
  kind: ToolDefinition['kind'],
  description: string,
  properties: Record<string, ToolProperty> = {},
  required: readonly string[] = [],
): ToolDefinition => ({
  name,
  kind,
  description: `${description} ${kind === 'propose' ? `${CARD} ` : ''}${NOT_RUNNING}`,
  inputSchema: {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  },
});

const PROJECT = text('A project key or name; absent: every project.');
const TICKET = text('A ticket code, such as API-12.');
const SCOPE = text('The part of the work: the full chain by default.', JOB_SCOPES);
const REASON = text('Why, in one or two sentences, for the user who decides.');
const CHILD = text('A child of this master: its ticket code, or the start of its instance id.');

export const TOOLS: readonly ToolDefinition[] = [
  tool(
    'list_instances',
    'read',
    "Lists Dranops' instances (agent sessions and their worktrees) with their project, ticket, branch and status, the ones that need the user first.",
    { project: PROJECT },
  ),
  tool(
    'pending_items',
    'read',
    'Lists what waits for the user: instances that need an answer or a permission, and cards not yet decided.',
  ),
  tool(
    'list_projects',
    'read',
    'Lists the projects Dranops knows, with their key, folder, side (Windows or a WSL distribution) and GitHub repository.',
  ),
  tool(
    'list_tickets',
    'read',
    'Lists the tickets of a project or of every project, as last read (GitHub issues as of the last sync), with a filter such as "state:open label:bug -assignee:@me".',
    { project: PROJECT, filter: text('A ticket filter; absent: the open tickets.') },
  ),
  tool(
    'ticket_detail',
    'read',
    'Reads one ticket: its text, state, labels, branches (local or on origin), pull requests and instances.',
    { ticket: TICKET },
    ['ticket'],
  ),
  tool(
    'propose_ticket_sync',
    'propose',
    "Proposes to read a project's GitHub issues and pull requests again: the only tool that reaches the network, so the user decides.",
    { project: PROJECT, reason: REASON },
    ['reason'],
  ),
  tool(
    'preview_start',
    'read',
    'Says what starting an instance would do, changing nothing: the branch it would create or join, the folder or worktree it would get, warnings and refusals (git preflight). Nothing is fetched.',
    {
      project: text('A project key or name; absent: the ticket’s first project.'),
      ticket: TICKET,
      scope: SCOPE,
      branch: text('A branch to join or create instead of the one Dranops would choose.'),
      add_projects: texts('More projects the instance works in.'),
    },
  ),
  tool(
    'propose_dispatch',
    'propose',
    'Proposes to start an instance on a ticket, or on a project without a ticket: the user sees the launch card filled with these choices and its preview, and may change them before starting.',
    {
      project: text('A project key or name; absent: the ticket’s first project.'),
      ticket: TICKET,
      scope: SCOPE,
      branch: text('A branch to join or create.'),
      agent: text('The agent the session runs as.'),
      model: text('The model of the session.'),
      effort: text('How hard the agent works on each answer.'),
      prompt: text('The first message, after the ticket.'),
      add_projects: texts('More projects the instance works in.'),
      reason: REASON,
    },
    ['reason'],
  ),
  tool(
    'list_agents',
    'read',
    "Lists the agent definitions: the user's and each project's, with what each one does.",
    { project: PROJECT },
  ),
  tool(
    'read_agent',
    'read',
    'Reads one agent definition: its description, tools, model and instructions.',
    {
      name: text('The agent’s name.'),
      project: text('The project it belongs to; absent: the user’s agents.'),
    },
    ['name'],
  ),
  tool(
    'list_services',
    'read',
    "Lists the user's services, the commands Dranops keeps running beside the work (a tunnel, a development server): each one's command, project, port, health check and variables. A secret variable is given by its name only.",
    { project: PROJECT },
  ),
  tool(
    'propose_service',
    'propose',
    'Proposes a new service: the user sees the service editor filled with it, may change it, and types any secret value there.',
    {
      name: text('Its name, as the services column shows it.'),
      command: text('The command line, run by the shell of its side.'),
      project: text(
        'The project it belongs to, whose folder and side it runs in; absent: a service of its own on Windows.',
      ),
      cwd: text('A folder to run it in, instead of the project’s.'),
      port: text('The port it listens on, as a number.'),
      start: text('When it starts: when the user clicks Start, or with Dranops.', [
        'manual',
        'startup',
      ]),
      health: text(
        'How Dranops knows it is healthy: its process runs, its port answers, its output shows a pattern, or a check command succeeds.',
        ['process', 'port', 'output', 'command'],
      ),
      pattern: text('For health "output": the pattern its output shows when it is ready.'),
      check: text('For health "command": the command that succeeds while it is healthy.'),
      wait_port: text('A port that must answer before it starts.'),
      variables: texts('Environment variables, each as NAME=value. Never a secret here.'),
      secret_variables: texts(
        'The names only of secret variables: the user types their values, which Dranops keeps in the system credential store.',
      ),
      reason: REASON,
    },
    ['name', 'command', 'reason'],
  ),
  tool(
    'propose_agent',
    'propose',
    "Proposes a new agent definition, for the user's agents, a project, or a part of a project (a folder). An existing definition is never replaced.",
    {
      name: text('Lower-case letters, digits and hyphens, starting with a letter.'),
      project: text('The project it belongs to; absent: the user’s agents.'),
      folder: text('For an agent of a part of the project: that folder.'),
      description: text('When to use it: the agent CLI chooses agents on this text.'),
      prompt: text('Its instructions.'),
      tools: texts('The tools it may use; absent: all of the session’s.'),
      model: text('Its model.'),
      reason: REASON,
    },
    ['name', 'description', 'prompt', 'reason'],
  ),
  tool(
    'notify_user',
    'notify',
    'Shows the user a short notification from this session, for something they should know now. Use it rarely: a question waits in the session by itself.',
    { message: text('One or two sentences.') },
    ['message'],
  ),
  tool(
    'add_note',
    'note',
    'Writes a note in Dranops, on this instance and its ticket, that the user and later sessions can read.',
    { text: text('The note.'), ticket: text('The ticket it is about; absent: this instance’s.') },
    ['text'],
  ),
  tool(
    'list_notes',
    'read',
    'Reads the notes written on a ticket, or on this instance, newest first.',
    { ticket: text('A ticket code; absent: this instance’s notes.') },
  ),
  tool(
    'step_report',
    'workflow',
    'Reports the end of the workflow step this session runs, as its prompt asks. Dranops then starts the next step, or waits for the user at a gate: stop after reporting.',
    {
      outcome: text(
        '"done" when the step did its work; "failed" when the work did not succeed, saying why (it runs again on a more capable model); "blocked" when something outside the work stops you, such as a missing remote, access or tool, which a more capable model would not fix (the user decides); "rework" (reviews only) when the work must change, saying what; "needs-input" when you asked the user something in the session.',
        ['done', 'failed', 'blocked', 'rework', 'needs-input'],
      ),
      summary: text('What was done or found, for the user and the next steps: a few sentences.'),
    },
    ['outcome', 'summary'],
  ),
  tool(
    'workflow_recommend',
    'workflow',
    "Gives the analysis' recommendation for the rest of this workflow, before its step_report. Changes that make it safer (a step made human, a more capable model, a check added) apply at once and the user is told; changes that make it more automatic or cheaper (a step made automatic, a cheaper model, a step skipped) become a card the user decides. The user's own choices stay.",
    {
      complexity: text('How hard the ticket is.', ['trivial', 'standard', 'critical']),
      reason: text('Why, in one or two sentences, for the user.'),
      modes: texts(
        'Steps whose mode should change, as step=auto or step=human, each optionally followed by ": reason".',
      ),
      models: texts(
        'Steps whose model should change, as step=model, each optionally followed by ": reason".',
      ),
      skip: texts('Steps not worth running, each optionally followed by ": reason".'),
      add: texts(
        'Checks to add before the delivery: review, security-review, unit-tests or manual-test.',
      ),
    },
    ['reason'],
  ),
  tool(
    'step_require_human',
    'workflow',
    'Makes an automatic step of this workflow (this one or a later one) wait for the user, when you see a risk the user should judge: it then stops at a gate. Use it for a real risk, not by habit. No tool makes a step automatic: only the user does.',
    {
      step: text('The step to make human, as named in the workflow.'),
      reason: text('The risk, in one or two sentences, for the user who decides.'),
    },
    ['step', 'reason'],
  ),
  tool(
    'card_status',
    'read',
    'Reads what became of a card this session proposed: waiting, approved (and what was done), or rejected.',
    { card: text('The id a propose_* tool gave.') },
    ['card'],
  ),
  tool(
    'list_children',
    'read',
    "For the master of a feature: lists its children, the instances working on the feature's tickets, with their status, their workflow's stage and why one needs the user, those first. Their summaries only, never their transcripts.",
  ),
  tool(
    'child_detail',
    'read',
    "For the master of a feature: reads one child, its workflow's steps with their step reports, and the notes on its ticket, newest first.",
    { child: CHILD },
    ['child'],
  ),
  tool(
    'send_child_note',
    'note',
    "For the master of a feature: sends a note to one child. It is written on the child's ticket, and reaches the child's session when it is not working: typed at its prompt, or given to the next step of its workflow.",
    { child: CHILD, text: text('The note, for the child to act on.') },
    ['child', 'text'],
  ),
  tool(
    'propose_remote_command',
    'propose',
    'For a support session: proposes one command to run on a server of the support request, in its SSH terminal. The user sees the whole command and runs it with a click; nothing runs before. Its output and exit code come back to you in this session when the user sends them, secrets masked.',
    {
      server: text('The server, as the support request names it.'),
      command: text(
        'The whole command, for a POSIX shell (bash, sh, zsh): one at a time, nothing that waits for input or takes the whole screen.',
      ),
      reason: REASON,
    },
    ['server', 'command', 'reason'],
  ),
  tool(
    'propose_local_command',
    'propose',
    "For a support session: proposes one command to run on the user's own machine, in a local shell of the session. The user sees the whole command and runs it with a click; nothing runs before. Its output and exit code come back to you in this session when the user sends them, secrets masked.",
    {
      command: text('The whole command, for the local shell: one at a time.'),
      reason: REASON,
    },
    ['command', 'reason'],
  ),
  tool(
    'read_result',
    'read',
    'For a support session: reads what the user sent you, a command’s output and exit code or text the user selected in a terminal, secrets masked. Dranops tells you in this session when the user sends something, with its id.',
    { result: text('The id Dranops gave: a card’s id, or that of text the user sent.') },
    ['result'],
  ),
];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}

/** Why the arguments do not fit the tool's schema; undefined when they do. */
export function checkToolArguments(tool: ToolDefinition, args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return 'The arguments must be an object.';
  }
  const given = args as Record<string, unknown>;
  const { properties, required = [] } = tool.inputSchema;
  for (const name of Object.keys(given)) {
    if (!(name in properties)) return `"${name}" is not an argument of ${tool.name}.`;
  }
  for (const name of required) {
    if (given[name] === undefined) return `"${name}" is required.`;
  }
  for (const [name, property] of Object.entries(properties)) {
    const value = given[name];
    if (value === undefined) continue;
    if (property.type === 'array') {
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
        return `"${name}" must be a list of texts.`;
      }
      continue;
    }
    if (typeof value !== 'string') return `"${name}" must be a text.`;
    if (property.enum !== undefined && !property.enum.includes(value)) {
      return `"${name}" must be one of: ${property.enum.join(', ')}.`;
    }
  }
  return undefined;
}
