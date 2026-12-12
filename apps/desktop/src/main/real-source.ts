// The overview from the user's own data: the same store and the same reading of
// sessions as the command line, so both always agree.

import os from 'node:os';
import path from 'node:path';

import { agentHomes, ClaudeAdapter } from '@dranops/agent-claude';
import {
  DEFAULT_SETTINGS,
  followMoves,
  HOST,
  hookState,
  instancesSpec,
  markSeen,
  projectsSpec,
  seenSpec,
  sessionRows,
  settingsSpec,
  ticketsSpec,
  type CollectionSpec,
  type HookState,
  type Language,
  type StatusFile,
} from '@dranops/core';
import {
  FileStore,
  hostProcesses,
  readAllStatus,
  readSessionEvents,
  readSessionStatus,
  runningDistros,
  wslHome,
  wslProcesses,
} from '@dranops/node';

import type { InstanceView, Outcome } from '../shared/contract.js';
import type { Snapshot, Source } from './source.js';
import { openInTerminal, type TerminalAccess } from './terminal.js';
import {
  instanceView,
  listedRows,
  projectViews,
  quotaViews,
  stoppedDistroNotes,
  ticketViews,
  wantedSessions,
} from './views.js';

export function realSource(options: { dataDir: string; terminal: TerminalAccess }): Source {
  const { dataDir } = options;
  const store = new FileStore(dataDir);
  const withWsl = process.platform === 'win32';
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

  return {
    demo: false,
    watched: [path.join(dataDir, 'events'), path.join(dataDir, 'status')],

    async collect(): Promise<Snapshot> {
      const now = new Date().toISOString();
      const stored = await load(instancesSpec);
      const facts = await adapter.snapshot({ include: wantedSessions(stored) });
      let instances = stored;
      if (stored.some((i) => followMoves(i, facts, now) !== i)) {
        const updated = await store.update(instancesSpec, (fresh) =>
          fresh.map((i) => followMoves(i, facts, now)),
        );
        if (updated.ok) instances = [...updated.value];
      }
      const [projects, tickets, seen, settings, allStatus, running] = await Promise.all([
        load(projectsSpec),
        load(ticketsSpec),
        load(seenSpec),
        load(settingsSpec),
        readAllStatus(dataDir),
        withWsl ? runningDistros() : Promise.resolve([]),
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
      return {
        now,
        language: (settings[0] ?? DEFAULT_SETTINGS).language,
        projects: projectViews(projects),
        tickets: ticketViews(tickets, projects),
        instances: listedRows(rows).map(instanceView),
        quotas: quotaViews(allStatus, now),
        notes: stoppedDistroNotes(projects, running),
      };
    },

    async markSeen(sessionIds) {
      if (sessionIds.length === 0) return;
      const now = new Date().toISOString();
      await store.update(seenSpec, (seen) => markSeen(seen, sessionIds, now));
    },

    async setLanguage(language: Language): Promise<Outcome> {
      const result = await store.update(settingsSpec, (items) => [
        { ...(items[0] ?? DEFAULT_SETTINGS), language },
      ]);
      return result.ok
        ? { ok: true }
        : { ok: false, error: { key: 'error.store', params: { reason: result.error } } };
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

    startTicket(ticketId: string): Promise<Outcome> {
      return openInTerminal(options.terminal, `start-${ticketId}`, ['start', '--ticket', ticketId]);
    },
  };
}
