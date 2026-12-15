// What the app answers to an agent's tool call. Reads come from the same source
// as the window; a proposal becomes a card and nothing else happens until the
// user decides it. Answers are English: the agent reads them, not the user.

import { checkAgentName, defaultModel, MODELS, stepPermissions } from '@dranops/agent-claude';
import {
  cardStatusText,
  changeMode,
  classifyCommand,
  SUPPORT_TOOLS,
  parseRecommendation,
  recommendWorkflow,
  type StepKind,
  reportStep,
  type StepReport,
  type Workflow,
  checkToolArguments,
  findTool,
  notesFor,
  proposalCard,
  validPort,
  type Card,
} from '@dranops/core';

import type { InstanceView, LaunchChoice, Message } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import type { Source } from './source.js';
import { serviceViews } from './service-views.js';

export interface ToolCaller {
  /** The instance whose session called, when the bridge said it. */
  readonly instanceId?: string;
}

export interface ToolAnswer {
  readonly text: string;
  readonly isError?: boolean;
}

export interface ToolAnswerContext {
  readonly source: Source;
  readonly notify: (message: string, caller: ToolCaller) => void;
  readonly newId: (prefix: string) => string;
  readonly now: () => string;
  /** What the user sent a support session, by its id; the session's own only. */
  readonly readResult: (id: string, instanceId: string) => string | undefined;
}

type Args = Readonly<Record<string, string | readonly string[]>>;

const english = translator('en');
const refused = (text: string): ToolAnswer => ({ text, isError: true });
const failed = (error: Message): ToolAnswer => refused(english(error.key, error.params));
const data = (value: unknown): ToolAnswer => ({ text: JSON.stringify(value, null, 2) });
const str = (args: Args, name: string): string | undefined => {
  const value = args[name];
  return typeof value === 'string' ? value : undefined;
};
const isSupportTool = (name: string) => (SUPPORT_TOOLS as readonly string[]).includes(name);

const list = (args: Args, name: string): readonly string[] | undefined => {
  const value = args[name];
  return Array.isArray(value) ? (value as readonly string[]) : undefined;
};

/** A start's choices from a tool's arguments. */
function launchChoice(args: Args): LaunchChoice {
  const pick = (name: string) => str(args, name);
  const choice: Record<string, unknown> = {};
  for (const name of [
    'project',
    'ticket',
    'scope',
    'branch',
    'agent',
    'model',
    'effort',
    'prompt',
  ]) {
    const value = pick(name);
    if (value !== undefined) choice[name] = value;
  }
  const more = list(args, 'add_projects');
  if (more !== undefined) choice.addProjects = more;
  return choice;
}

export async function answerTool(
  name: string,
  rawArgs: unknown,
  caller: ToolCaller,
  ctx: ToolAnswerContext,
): Promise<ToolAnswer> {
  const tool = findTool(name);
  if (!tool) return refused(`Dranops has no tool ${name}.`);
  const args = (rawArgs ?? {}) as Args;
  const { source } = ctx;
  const wrong = checkToolArguments(tool, args);
  if (wrong !== undefined) {
    // A step's report that cannot be read fails the step, where the user sees it.
    if (tool.name === 'step_report' && caller.instanceId !== undefined) {
      return unreadableReport(source, caller.instanceId, wrong, ctx.now());
    }
    return refused(wrong);
  }

  /** A project by key or name, any letter case. */
  const projectOf = async (given: string | undefined) => {
    if (given === undefined) return { ok: true as const, key: undefined };
    const { projects } = await source.collect();
    const wanted = given.toLowerCase();
    const found = projects.find(
      (p) => p.key.toLowerCase() === wanted || p.name.toLowerCase() === wanted,
    );
    return found ? { ok: true as const, key: found.key } : { ok: false as const };
  };
  const callerInstance = async () => {
    if (caller.instanceId === undefined) return undefined;
    const { instances } = await source.collect();
    return instances.find((i) => i.instanceId === caller.instanceId);
  };

  // A support session has its own tools, and those of development refuse it.
  if (!isSupportTool(tool.name) && (await callerInstance())?.role === 'support') {
    return refused(`A support session has the support tools only: ${listed([...SUPPORT_TOOLS])}.`);
  }

  switch (tool.name) {
    case 'propose_remote_command':
    case 'propose_local_command': {
      const support = (await callerInstance())?.support;
      if (support === undefined) {
        return refused('Only a support session proposes commands: this session is not one.');
      }
      const command = (str(args, 'command') ?? '').trim();
      if (command === '') return refused('Give the whole command.');
      const server = str(args, 'server');
      if (tool.name === 'propose_remote_command' && !support.servers.includes(server ?? '')) {
        return refused(
          support.servers.length === 0
            ? `No SSH terminal to ${String(server)}: this request has no server, only local commands.`
            : `No SSH terminal to ${String(server)}: the servers of this request are ${listed(support.servers)}.`,
        );
      }
      const card = proposalCard(
        tool.name,
        { ...args, command, class: classifyCommand(command) },
        caller,
        ctx.newId('card'),
        ctx.now(),
      );
      if (!card) return refused(`Dranops has no tool ${name}.`);
      const saved = await source.addCard(card);
      if (!saved.ok) return failed(saved.error);
      return {
        text: `Proposed as card ${card.id}. The user sees the whole command and runs it with a click; its output and exit code come back to you in this session when the user sends them.`,
      };
    }

    case 'read_result': {
      const id = str(args, 'result') ?? '';
      const text =
        caller.instanceId === undefined ? undefined : ctx.readResult(id, caller.instanceId);
      return text !== undefined
        ? { text }
        : refused(
            `Nothing was sent as ${id}: the user has not sent it yet, or Dranops restarted since; ask the user to send it again.`,
          );
    }

    case 'list_projects':
      return data((await source.collect()).projects);

    case 'list_instances': {
      const project = await projectOf(str(args, 'project'));
      if (!project.ok) return { text: `No project ${String(str(args, 'project'))}.` };
      const { instances } = await source.collect();
      return data(
        instances.filter((i) => project.key === undefined || i.projectKey === project.key),
      );
    }

    case 'pending_items': {
      const [{ instances }, cards] = await Promise.all([source.collect(), source.cards()]);
      return data({
        instances: instances.filter((i) => i.status.startsWith('needs-you')),
        cards: cards.filter((c) => c.state === 'waiting'),
      });
    }

    case 'list_tickets': {
      const project = await projectOf(str(args, 'project'));
      if (!project.ok) return { text: `No project ${String(str(args, 'project'))}.` };
      const result = await source.listTickets(project.key, str(args, 'filter'));
      return result.ok ? data(result.tickets) : failed(result.error);
    }

    case 'ticket_detail': {
      const result = await source.ticketDetail(str(args, 'ticket') ?? '');
      return result.ok ? data(result.detail) : failed(result.error);
    }

    case 'preview_start': {
      const result = await source.previewStart(launchChoice(args));
      return result.ok ? data(result.preview) : failed(result.error);
    }

    case 'list_agents':
    case 'read_agent': {
      const result = await source.listAgents();
      if (!result.ok) return failed(result.error);
      const project = await projectOf(str(args, 'project'));
      if (!project.ok) return { text: `No project ${String(str(args, 'project'))}.` };
      const places = result.view.places.filter((p) =>
        tool.name === 'read_agent' || project.key !== undefined ? p.project === project.key : true,
      );
      if (tool.name === 'list_agents') return data(places);
      const wanted = str(args, 'name');
      const agent = places.flatMap((p) => p.agents).find((a) => a.name === wanted);
      return agent ? data(agent) : refused(`No agent ${String(wanted)} there.`);
    }

    case 'list_services': {
      const project = await projectOf(str(args, 'project'));
      if (!project.ok) return { text: `No project ${String(str(args, 'project'))}.` };
      const projects = await source.serviceProjects();
      const shown = serviceViews(await source.services(), projects).filter(
        (s) => project.key === undefined || s.projectKey === project.key,
      );
      return data(shown);
    }

    case 'propose_dispatch':
    case 'propose_agent':
    case 'propose_service':
    case 'propose_ticket_sync': {
      if (tool.name === 'propose_agent') {
        const bad = checkAgentName(str(args, 'name') ?? '');
        if (bad !== undefined) return refused(bad);
      }
      if (tool.name === 'propose_service') {
        for (const name of ['port', 'wait_port']) {
          const port = str(args, name);
          if (port !== undefined && !validPort(Number(port))) {
            return refused('The port must be a number from 1 to 65535.');
          }
        }
      }
      const card = proposalCard(tool.name, args, caller, ctx.newId('card'), ctx.now());
      if (!card) return refused(`Dranops has no tool ${name}.`);
      const saved = await source.addCard(card);
      if (!saved.ok) return failed(saved.error);
      return {
        text: `Proposed as card ${card.id}. The user decides; read the decision with card_status.`,
      };
    }

    case 'card_status': {
      const id = str(args, 'card');
      const card = (await source.cards()).find((c: Card) => c.id === id);
      return card ? { text: cardStatusText(card) } : refused(`No card ${String(id)}.`);
    }

    case 'add_note': {
      const ticket = str(args, 'ticket') ?? (await callerInstance())?.ticketId;
      if (ticket === undefined && caller.instanceId === undefined) {
        return refused("Give the ticket: this session is not one of Dranops' instances.");
      }
      const saved = await source.addNote({
        id: ctx.newId('note'),
        createdAt: ctx.now(),
        text: str(args, 'text') ?? '',
        author: 'agent',
        ...(caller.instanceId !== undefined ? { instanceId: caller.instanceId } : {}),
        ...(ticket !== undefined ? { ticket } : {}),
      });
      if (!saved.ok) return failed(saved.error);
      return { text: ticket !== undefined ? `Noted on ${ticket}.` : 'Noted on this instance.' };
    }

    case 'list_notes': {
      const ticket = str(args, 'ticket');
      const about =
        ticket !== undefined
          ? { ticket }
          : caller.instanceId !== undefined
            ? { instanceId: caller.instanceId }
            : undefined;
      if (!about) return refused("Give the ticket: this session is not one of Dranops' instances.");
      return data(notesFor(await source.notes(), about));
    }

    case 'step_report': {
      if (caller.instanceId === undefined) {
        return refused("This session is not one of Dranops' instances: it runs no workflow step.");
      }
      const report = {
        outcome: str(args, 'outcome') as StepReport['outcome'],
        summary: str(args, 'summary') ?? '',
      };
      let stepId = '';
      const result = await source.updateWorkflow(caller.instanceId, (workflow) => {
        const running = workflow.steps.find((s) => s.state === 'running');
        if (!running) return { ok: false, error: 'No step of this workflow is running.' };
        stepId = running.id;
        return reportStep(workflow, running.id, report, MODELS, ctx.now());
      });
      if (!result.ok) return refused(result.error);
      return { text: reportAnswer(result.value, stepId) };
    }

    case 'workflow_recommend': {
      if (caller.instanceId === undefined) {
        return refused("This session is not one of Dranops' instances: it runs no workflow.");
      }
      const recommendation = parseRecommendation(args);
      if (!recommendation.ok) return refused(recommendation.error);
      let applied: readonly string[] = [];
      let proposed: Readonly<Record<string, readonly string[]>> = {};
      const result = await source.updateWorkflow(caller.instanceId, (workflow) => {
        const running = workflow.steps.find((s) => s.state === 'running');
        if (running?.kind !== 'analysis') {
          return {
            ok: false,
            error: `Only the analysis recommends a workflow: the step running is ${running?.id ?? 'none'}.`,
          };
        }
        const done = recommendWorkflow(workflow, recommendation.value, {
          models: MODELS,
          newStep: (kind: StepKind) => ({
            id: kind,
            kind,
            mode: 'auto',
            permissions: stepPermissions(kind),
            model: defaultModel(kind),
          }),
          now: ctx.now(),
        });
        if (!done.ok) return done;
        applied = done.value.applied;
        proposed = { ...done.value.proposed };
        return { ok: true, value: done.value.workflow };
      });
      if (!result.ok) return refused(result.error);
      const lines: string[] = [];
      if (applied.length > 0) {
        lines.push(`Applied: ${applied.join('; ')}`);
        ctx.notify(`The analysis made the workflow safer: ${applied.join('; ')}`, caller);
      }
      const waiting = Object.values(proposed).flat();
      if (waiting.length > 0) {
        const card: Card = {
          id: ctx.newId('card'),
          kind: 'workflow',
          state: 'waiting',
          createdAt: ctx.now(),
          instanceId: caller.instanceId,
          reason: recommendation.value.reason,
          proposal: proposed,
        };
        const saved = await source.addCard(card);
        if (!saved.ok) return failed(saved.error);
        lines.push(`Proposed to the user on card ${card.id}: ${waiting.join(', ')}.`);
      }
      if (lines.length === 0) lines.push('Nothing to change.');
      lines.push('Now report the analysis with step_report.');
      return { text: lines.join('\n') };
    }

    case 'step_require_human': {
      if (caller.instanceId === undefined) {
        return refused("This session is not one of Dranops' instances: it runs no workflow.");
      }
      const stepId = str(args, 'step') ?? '';
      const reason = str(args, 'reason') ?? '';
      let outcome = 'kept';
      const result = await source.updateWorkflow(caller.instanceId, (workflow) => {
        const changed = changeMode(workflow, stepId, 'human', { by: 'agent', reason }, ctx.now());
        if (!changed.ok) return changed;
        outcome = changed.value.outcome;
        return { ok: true, value: changed.value.workflow };
      });
      if (!result.ok) return refused(result.error);
      if (outcome !== 'applied') {
        return {
          text: `Step ${stepId} already waits for the user, or the user chose its mode: nothing changes.`,
        };
      }
      ctx.notify(`Step ${stepId} will wait for you: ${reason}`, caller);
      return { text: `Step ${stepId} now waits for the user at its gate.` };
    }

    case 'list_children':
    case 'child_detail':
    case 'send_child_note': {
      const { instances } = await source.collect();
      const master = instances.find(
        (i) => caller.instanceId !== undefined && i.instanceId === caller.instanceId,
      );
      const feature = master?.feature;
      if (master === undefined || feature === undefined) {
        return refused('Only a master has children: this session is not one.');
      }
      const children = feature.children.map((c) => ({
        standing: c,
        view: instances.find((i) => i.key === c.key),
      }));
      if (tool.name === 'list_children') {
        const first = (standing: string) => (standing === 'needs-you' ? 0 : 1);
        return data({
          feature: feature.name,
          tickets: feature.tickets,
          status: feature.status,
          children: [...children]
            .sort((a, b) => first(a.standing.standing) - first(b.standing.standing))
            .map(({ standing, view }) => childSummary(standing, view)),
        });
      }
      const given = (str(args, 'child') ?? '').toLowerCase();
      const found = children.find(
        ({ standing }) =>
          standing.ticketId?.toLowerCase() === given ||
          (given.length >= 4 && standing.key.toLowerCase().startsWith(given)),
      );
      if (found === undefined) {
        const names = children.map(({ standing }) => standing.ticketId ?? standing.key.slice(0, 8));
        return refused(
          `${str(args, 'child') ?? ''} is not a child of this master: its children are ${listed(names)}.`,
        );
      }
      const name = found.standing.ticketId ?? found.standing.key.slice(0, 8);
      if (tool.name === 'child_detail') {
        const notes = notesFor(
          await source.notes(),
          found.standing.ticketId !== undefined
            ? { ticket: found.standing.ticketId }
            : { instanceId: found.standing.key },
        );
        const workflow = found.view?.workflow;
        return data({
          ...childSummary(found.standing, found.view),
          ...(found.view?.lastAnswer !== undefined ? { lastAnswer: found.view.lastAnswer } : {}),
          ...(workflow !== undefined
            ? {
                workflow: {
                  stage: workflow.stage,
                  next: workflow.next,
                  steps: workflow.steps.map((step) => ({
                    id: step.id,
                    state: step.state,
                    mode: step.mode,
                    ...(step.summary !== undefined ? { report: step.summary } : {}),
                  })),
                },
              }
            : {}),
          notes,
        });
      }
      const saved = await source.addNote({
        id: ctx.newId('note'),
        createdAt: ctx.now(),
        text: str(args, 'text') ?? '',
        author: 'agent',
        instanceId: found.standing.key,
        ...(found.standing.ticketId !== undefined ? { ticket: found.standing.ticketId } : {}),
        to: found.standing.key,
        from: master.key,
      });
      if (!saved.ok) return failed(saved.error);
      return { text: `Noted for ${name}: it reaches its session when the session is not working.` };
    }

    case 'notify_user':
      ctx.notify(str(args, 'message') ?? '', caller);
      return { text: 'Shown to the user.' };

    default:
      return refused(`Dranops has no tool ${name}.`);
  }
}

/** "A, B and C". */
const listed = (items: readonly string[]): string =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

/** A child as its master reads it: where it stands, never what it said. */
function childSummary(
  standing: NonNullable<InstanceView['feature']>['children'][number],
  view: InstanceView | undefined,
) {
  return {
    child: standing.ticketId ?? standing.key.slice(0, 8),
    instance: standing.key,
    standing: standing.standing,
    ...(standing.why !== undefined ? { why: standing.why } : {}),
    ...(standing.step !== undefined ? { step: standing.step } : {}),
    ...(view !== undefined ? { status: view.status } : {}),
    ...(view?.projectKey !== undefined ? { project: view.projectKey } : {}),
    ...(view?.title !== undefined ? { title: view.title } : {}),
  };
}

/** What the agent is told once its step's report is recorded. */
function reportAnswer(workflow: Workflow, stepId: string): string {
  const step = workflow.steps.find((s) => s.id === stepId);
  switch (step?.state) {
    case 'done':
      return `Recorded: step ${stepId} is done. Stop here: Dranops runs the next step.`;
    case 'waiting':
      return `Recorded: step ${stepId} waits for the user's approval. Stop here.`;
    case 'running':
      return 'Recorded. Wait for the user to answer in this session, then report again.';
    case 'failed':
      return `Recorded: step ${stepId} failed. Stop here: the user decides what follows.`;
    default: {
      const back = workflow.steps.find((s) => s.state === 'pending' && s.feedback !== undefined);
      if (back !== undefined && back.id !== stepId) {
        return `Recorded: the work goes back to step ${back.id}. Stop here.`;
      }
      return `Recorded: step ${stepId} failed; Dranops runs it again on ${step?.model ?? 'the same model'}. Stop here.`;
    }
  }
}

/** A report that cannot be read: the running step fails with the reason, and runs again if it can. */
async function unreadableReport(
  source: Source,
  instanceId: string,
  wrong: string,
  now: string,
): Promise<ToolAnswer> {
  let stepId = '';
  const reason = `The report could not be read: ${wrong}`;
  const result = await source.updateWorkflow(instanceId, (workflow) => {
    const running = workflow.steps.find((s) => s.state === 'running');
    if (!running) return { ok: false, error: 'No step of this workflow is running.' };
    stepId = running.id;
    return reportStep(workflow, running.id, { outcome: 'failed', summary: reason }, MODELS, now);
  });
  if (!result.ok) return refused(wrong);
  const step = result.value.steps.find((s) => s.id === stepId);
  const next =
    step?.state === 'pending'
      ? `runs again on ${step.model ?? 'the same model'}`
      : 'waits for the user';
  return refused(
    `Your report could not be read (${wrong}): the step failed, and ${next}. Stop here.`,
  );
}
