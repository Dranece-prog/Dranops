// The overview from the user's own data: the same store and the same reading of
// sessions as the command line, so both always agree.

import os from 'node:os';
import path from 'node:path';

import { agentHomes, ClaudeAdapter, EFFORT_LEVELS, MODELS } from '@dranops/agent-claude';
import {
  DEFAULT_SETTINGS,
  followMoves,
  HOST,
  hookState,
  instancesSpec,
  journalDay,
  journalSpec,
  markSeen,
  projectsSpec,
  seenSpec,
  sessionRows,
  settingsSpec,
  ticketFiltersSpec,
  ticketsSpec,
  ticketSyncsSpec,
  ALL_PROJECTS_SCOPE,
  cardsSpec,
  decideCard,
  notesSpec,
  markDelivered,
  workflowsSpec,
  templatesSpec,
  servicesSpec,
  launchSetsSpec,
  parseTicketFilter,
  rememberFilter,
  type CollectionSpec,
  type HookState,
  type Appearance,
  type Language,
  type Settings,
  type StatusFile,
  type Result,
  type Workflow,
} from '@dranops/core';
import {
  distroTable,
  FileStore,
  hostProcesses,
  hostTable,
  probePort,
  localDay,
  readAllStatus,
  readCostLedgers,
  readSessionEvents,
  readSessionStatus,
  runningDistros,
  wslHome,
  wslProcesses,
} from '@dranops/node';

import type { InstanceView, Message, Outcome } from '../shared/contract.js';
import { createArgs, editArgs, parseAgents } from './agent-drafts.js';
import { parsePreview, startArgs, supportTemplateView } from './launch-choice.js';
import { templateViews, withTicketStages, withWorkflows } from './workflow-actions.js';
import type { Snapshot, Source } from './source.js';
import { serviceViews, withLaunchSets } from './service-views.js';
import { servedPorts, type PortReaders } from './session-ports.js';

/** Windows, or a running distribution, as the port probe reads it; nothing elsewhere yet. */
const PORT_READERS: PortReaders = {
  table: (side) => {
    if (process.platform !== 'win32') return Promise.reject(new Error('Windows only.'));
    return side === 'host' ? hostTable() : distroTable(side.slice('wsl:'.length));
  },
  probe: (port) => probePort(port),
};
import { openInTerminal, type TerminalAccess } from './terminal.js';
import {
  cardViews,
  instanceView,
  listedRows,
  rememberOutside,
  withCosts,
  withFeatures,
  projectViews,
  quotaViews,
  noteViews,
  stoppedDistroNotes,
  ticketDetailOf,
  ticketFilterViews,
  ticketSyncViews,
  ticketViews,
  wantedSessions,
} from './views.js';

/** Runs the bundled command line and gives what it printed, or why it refused. */
export type CliOutput = (
  args: readonly string[],
  timeoutMs?: number,
) => Promise<{ ok: true; out: string } | { ok: false; error: Message }>;

/** A sync runs gh up to four times for each project. */
const SYNC_TIMEOUT_MS = 5 * 60_000;

export function realSource(options: {
  dataDir: string;
  terminal: TerminalAccess;
  cli: CliOutput;
}): Source {
  const { dataDir } = options;
  const store = new FileStore(dataDir);
  /** Sessions started outside Dranops seen running, so that they stay listed once ended. */
  let outside = new Map<string, string>();
  const withWsl = process.platform === 'win32';
  /** Where a session's terminal can be brought to the front. */
  const canFocus = process.platform === 'win32' || process.platform === 'darwin';
  const adapter = new ClaudeAdapter(
    agentHomes(
      { environment: HOST, dir: path.join(os.homedir(), '.claude'), processes: hostProcesses() },
      withWsl
        ? { running: runningDistros, home: (d) => wslHome(d), processes: (d) => wslProcesses(d) }
        : undefined,
    ),
  );
  const rules = { caseInsensitive: process.platform === 'win32' || process.platform === 'darwin' };

  async function load<T>(spec: CollectionSpec<T>): Promise<T[]> {
    const result = await store.load(spec);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }

  const stored = (result: { ok: true } | { ok: false; error: string }): Outcome =>
    result.ok
      ? { ok: true }
      : { ok: false, error: { key: 'error.store', params: { reason: result.error } } };

  async function changeSettings(change: (settings: Settings) => Settings): Promise<Outcome> {
    return stored(
      await store.update(settingsSpec, (items) => [change(items[0] ?? DEFAULT_SETTINGS)]),
    );
  }

  return {
    demo: false,
    watched: [path.join(dataDir, 'events'), path.join(dataDir, 'status')],

    async collect(): Promise<Snapshot> {
      const now = new Date().toISOString();
      const stored = await load(instancesSpec);
      const facts = await adapter.snapshot({
        include: [...wantedSessions(stored), ...outside.keys()],
      });
      let instances = stored;
      if (stored.some((i) => followMoves(i, facts, now) !== i)) {
        const updated = await store.update(instancesSpec, (fresh) =>
          fresh.map((i) => followMoves(i, facts, now)),
        );
        if (updated.ok) instances = [...updated.value];
      }
      const [
        projects,
        tickets,
        seen,
        settings,
        allStatus,
        running,
        syncs,
        filters,
        cards,
        workflows,
        templates,
        services,
        launchSets,
        ledgers,
        notes,
      ] = await Promise.all([
        load(projectsSpec),
        load(ticketsSpec),
        load(seenSpec),
        load(settingsSpec),
        readAllStatus(dataDir),
        withWsl ? runningDistros() : Promise.resolve([]),
        load(ticketSyncsSpec),
        load(ticketFiltersSpec),
        load(cardsSpec),
        load(workflowsSpec),
        load(templatesSpec),
        load(servicesSpec),
        load(launchSetsSpec),
        readCostLedgers(dataDir),
        load(notesSpec),
      ]);
      const hooks = new Map<string, HookState>();
      const figures = new Map<string, StatusFile>();
      for (const f of facts) {
        const events = await readSessionEvents(dataDir, f.sessionId);
        if (events.length > 0) hooks.set(f.sessionId, hookState(events));
        const status = await readSessionStatus(dataDir, f.sessionId);
        if (status) figures.set(f.sessionId, status);
      }
      const rows = sessionRows(facts, projects, seen, now, rules, instances, hooks, figures);
      outside = rememberOutside(outside, facts, instances, now);
      // The ports a session's background tasks serve: read only when one runs.
      const serving = facts.flatMap((f) =>
        (hooks.get(f.sessionId)?.background ?? 0) > 0 && f.pids !== undefined && f.alive === true
          ? [{ sessionId: f.sessionId, environment: f.environment, pids: f.pids }]
          : [],
      );
      const ports = await servedPorts(serving, PORT_READERS);
      const shown = withWorkflows(
        withFeatures(
          listedRows(rows, new Set(outside.keys()))
            .map((row) => instanceView(row, { focus: canFocus }))
            .map((v) => {
              const served = ports.get(v.sessionId);
              return served !== undefined ? { ...v, ports: served } : v;
            }),
          instances,
          workflows,
          now,
        ),
        workflows,
      );
      const costed = withCosts(
        { instances: shown, tickets: withTicketStages(ticketViews(tickets, projects), shown) },
        ledgers,
        instances,
        localDay,
        now,
      );
      return {
        now,
        language: (settings[0] ?? DEFAULT_SETTINGS).language,
        ...supportTemplateView(settings[0]?.supportTemplate),
        projects: withLaunchSets(projectViews(projects), launchSets),
        tickets: costed.tickets,
        ticketSyncs: ticketSyncViews(projects, syncs),
        ticketFilters: ticketFilterViews(projects, filters),
        efforts: [...EFFORT_LEVELS],
        instances: costed.instances,
        quotas: quotaViews(allStatus, now),
        ...(costed.costs ? { costs: costed.costs } : {}),
        ...(settings[0]?.quotaProbeMinutes !== undefined
          ? { quotaProbeMinutes: settings[0].quotaProbeMinutes }
          : {}),
        ...(settings[0]?.appearance !== undefined ? { appearance: settings[0].appearance } : {}),
        ...(settings[0]?.welcomeDismissed === true ? { welcomeDismissed: true } : {}),
        cards: cardViews(cards, shown),
        templates: templateViews(templates),
        models: [...MODELS],
        notes: stoppedDistroNotes(projects, running),
        written: noteViews(notes, costed.instances, costed.tickets),
        services: serviceViews(services, projects),
      };
    },

    async services() {
      return load(servicesSpec);
    },

    async writeLaunchSets(apply) {
      return stored(await store.update(launchSetsSpec, (items) => apply(items)));
    },

    async writeServices(apply) {
      return stored(await store.update(servicesSpec, (items) => apply(items)));
    },

    async serviceProjects() {
      return load(projectsSpec);
    },

    async markSeen(sessionIds) {
      if (sessionIds.length === 0) return;
      const now = new Date().toISOString();
      await store.update(seenSpec, (seen) => markSeen(seen, sessionIds, now));
    },

    setLanguage(language: Language): Promise<Outcome> {
      return changeSettings((settings) => ({ ...settings, language }));
    },

    setAppearance(appearance: Appearance): Promise<Outcome> {
      return changeSettings((settings) => ({ ...settings, appearance }));
    },

    dismissWelcome(): Promise<Outcome> {
      return changeSettings((settings) => ({ ...settings, welcomeDismissed: true }));
    },

    async setTicketFilter(scope, text) {
      if (!parseTicketFilter(text).ok) return { ok: false, error: { key: 'error.filter' } };
      const projects = await load(projectsSpec);
      const id = scope === ALL_PROJECTS_SCOPE ? scope : projects.find((p) => p.key === scope)?.id;
      if (id === undefined) return { ok: false, error: { key: 'error.gone' } };
      const result = await store.update(ticketFiltersSpec, (items) =>
        rememberFilter(items, id, text),
      );
      return result.ok
        ? { ok: true }
        : { ok: false, error: { key: 'error.store', params: { reason: result.error } } };
    },

    async syncTickets(projectKey) {
      const result = await options.cli(
        ['ticket', 'sync', ...(projectKey !== undefined ? [projectKey] : [])],
        SYNC_TIMEOUT_MS,
      );
      return result.ok ? { ok: true } : result;
    },

    async listAgents() {
      const list = await options.cli(['agent', 'list', '--json']);
      if (!list.ok) return list;
      const proposals = await options.cli(['agent', 'proposals', '--json']);
      if (!proposals.ok) return proposals;
      const view = parseAgents(list.out, proposals.out);
      return view
        ? { ok: true, view }
        : { ok: false, error: { key: 'error.command', params: { reason: 'unexpected output' } } };
    },

    async createAgent(draft) {
      const result = await options.cli(createArgs(draft));
      return result.ok ? { ok: true } : result;
    },

    async editAgent(draft) {
      const result = await options.cli(editArgs(draft));
      return result.ok ? { ok: true } : result;
    },

    async listTickets(projectKey, filter) {
      const result = await options.cli([
        'ticket',
        'list',
        ...(projectKey !== undefined ? ['--project', projectKey] : ['--all']),
        ...(filter !== undefined ? ['--filter', filter] : []),
        '--json',
      ]);
      if (!result.ok) return result;
      try {
        return { ok: true, tickets: JSON.parse(result.out) as unknown };
      } catch {
        return {
          ok: false,
          error: { key: 'error.command', params: { reason: 'unexpected output' } },
        };
      }
    },

    cards: () => load(cardsSpec),

    async addCard(card) {
      return stored(await store.update(cardsSpec, (items) => [...items, card]));
    },

    async decideCard(id, state, outcome) {
      const now = new Date().toISOString();
      try {
        return stored(
          await store.update(cardsSpec, (items) => decideCard(items, id, state, outcome, now)),
        );
      } catch (e) {
        return {
          ok: false,
          error: { key: 'error.command', params: { reason: (e as Error).message } },
        };
      }
    },

    notes: () => load(notesSpec),

    async addNote(note) {
      return stored(await store.update(notesSpec, (items) => [...items, note]));
    },

    async markNotesDelivered(ids, at) {
      return stored(await store.update(notesSpec, (items) => markDelivered(items, ids, at)));
    },

    workflows: () => load(workflowsSpec),

    templates: () => load(templatesSpec),

    async saveTemplate(template) {
      return stored(
        await store.update(templatesSpec, (items) =>
          items.some((t) => t.id === template.id)
            ? items.map((t) => (t.id === template.id ? template : t))
            : [...items, template],
        ),
      );
    },

    async journal(day, today, needsYou) {
      const [instances, workflows, notes, cards, entries, ledgers] = await Promise.all([
        load(instancesSpec),
        load(workflowsSpec),
        load(notesSpec),
        load(cardsSpec),
        load(journalSpec),
        readCostLedgers(dataDir),
      ]);
      return journalDay({
        day,
        today,
        dayOf: localDay,
        instances,
        workflows,
        notes,
        ledgers,
        cards,
        entries,
        needsYou,
      });
    },

    async writeJournal(apply) {
      let refusal: string | undefined;
      const saved = await store.update(journalSpec, (items) => {
        const result = apply(items);
        if (result.ok) return result.value;
        refusal = result.error;
        return items;
      });
      if (!saved.ok) return stored(saved);
      return refusal === undefined
        ? { ok: true }
        : { ok: false, error: { key: 'journal.refused', params: { reason: refusal } } };
    },

    async updateWorkflow(instanceId, apply) {
      let outcome: Result<Workflow> = { ok: false, error: 'This instance follows no workflow.' };
      const saved = await store.update(workflowsSpec, (items) =>
        items.map((w) => {
          if (w.instanceId !== instanceId) return w;
          outcome = apply(w);
          return outcome.ok ? outcome.value : w;
        }),
      );
      return saved.ok ? outcome : saved;
    },

    async fetchOrigin(projectKey) {
      const result = await options.cli(['fetch', projectKey], SYNC_TIMEOUT_MS);
      return result.ok ? { ok: true } : result;
    },

    async previewStart(choice) {
      const result = await options.cli(['start', ...startArgs(choice), '--dry-run', '--json']);
      if (!result.ok) return result;
      const preview = parsePreview(result.out);
      return preview
        ? { ok: true, preview }
        : { ok: false, error: { key: 'error.command', params: { reason: 'unexpected output' } } };
    },

    async ticketDetail(id) {
      const result = await options.cli(['ticket', 'show', id, '--json']);
      if (!result.ok) return result;
      const detail = ticketDetailOf(result.out);
      return detail
        ? { ok: true, detail }
        : { ok: false, error: { key: 'error.command', params: { reason: 'unexpected output' } } };
    },

    async adoptSession(sessionId, ticketId) {
      const result = await options.cli([
        'adopt',
        sessionId,
        ...(ticketId !== undefined ? ['--ticket', ticketId] : []),
      ]);
      return result.ok ? { ok: true } : result;
    },

    async focusSession(sessionId) {
      const result = await options.cli(['focus', sessionId]);
      return result.ok ? { ok: true } : result;
    },

    openTerminal(instance: InstanceView): Promise<Outcome> {
      if (instance.instanceId === undefined) {
        return Promise.resolve({ ok: false, error: { key: 'error.no-instance' } });
      }
      return openInTerminal(options.terminal, `resume-${instance.instanceId.slice(0, 8)}`, [
        'resume',
        instance.instanceId,
      ]);
    },
  };
}
