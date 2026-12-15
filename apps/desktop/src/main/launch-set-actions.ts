// Saves a project's launch terminals from the window: what the window sent is
// read as terminals, checked, and written in place of the project's set.

import {
  checkLaunchSet,
  type LaunchSet,
  type LaunchTerminal,
  type WaitCondition,
} from '@dranops/core';

import type { Message, Outcome } from '../shared/contract.js';

export interface LaunchSetContext {
  readonly projects: () => Promise<readonly { readonly id: string; readonly key: string }[]>;
  readonly write: (apply: (items: readonly LaunchSet[]) => LaunchSet[]) => Promise<Outcome>;
  readonly now: () => string;
}

export type SaveLaunchSetOutcome =
  | { ok: true }
  | { ok: false; problems: { index: number; message: Message }[] }
  | { ok: false; error: Message };

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function waitOf(raw: unknown): WaitCondition | undefined {
  const wait = raw as {
    kind?: unknown;
    port?: unknown;
    service?: unknown;
    pattern?: unknown;
  } | null;
  if (wait?.kind === 'port') return { kind: 'port', port: Number(wait.port) };
  if (wait?.kind === 'output') {
    return {
      kind: 'output',
      service: text(wait.service),
      pattern: typeof wait.pattern === 'string' ? wait.pattern : '',
    };
  }
  return undefined;
}

/** A terminal as the window sent it; anything else is an empty one, for the check to name. */
function terminalOf(raw: unknown): LaunchTerminal {
  const value = raw as { name?: unknown; command?: unknown; waitFor?: unknown } | null;
  const waitFor = waitOf(value?.waitFor);
  return {
    name: text(value?.name),
    command: text(value?.command),
    ...(waitFor !== undefined ? { waitFor } : {}),
  };
}

export async function saveLaunchSet(
  ctx: LaunchSetContext,
  projectKey: string,
  raw: unknown,
): Promise<SaveLaunchSetOutcome> {
  const project = (await ctx.projects()).find(
    (p) => p.key.toLowerCase() === projectKey.toLowerCase(),
  );
  if (!project)
    return { ok: false, error: { key: 'error.no-project', params: { key: projectKey } } };
  const terminals = (Array.isArray(raw) ? raw : []).map(terminalOf);
  const problems = checkLaunchSet(terminals);
  if (problems.length > 0) {
    return {
      ok: false,
      problems: problems.map((p) => ({
        index: p.index,
        message: {
          key: `launch-problem.${p.code}`,
          ...(p.params !== undefined ? { params: p.params } : {}),
        },
      })),
    };
  }
  const written = await ctx.write((sets) => [
    ...sets.filter((s) => s.projectId !== project.id),
    ...(terminals.length > 0 ? [{ projectId: project.id, terminals, updatedAt: ctx.now() }] : []),
  ]);
  return written.ok ? { ok: true } : written;
}
