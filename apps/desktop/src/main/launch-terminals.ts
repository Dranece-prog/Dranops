// Starts a project's launch terminals for an instance: every shell opens at
// once, and each command is typed into its shell when what it waits for is
// there, or after a minute, saying so. The same wait rule as services.

import { waitDecision, type LaunchTerminal } from '@dranops/core';

import type { Message, Outcome } from '../shared/contract.js';
import type { Timers } from './scheduler.js';

/** How often a waiting terminal looks again. */
const WAIT_POLL_MS = 2000;

// Colours and titles left out of the output a pattern is looked for in.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b./g;

export interface LaunchTerminalsDeps {
  /** Opens a shell tab with this name in the instance's folder. */
  readonly open: (
    name: string,
  ) => Promise<{ ok: true; terminalId: string } | { ok: false; error: Message }>;
  readonly write: (terminalId: string, data: string) => void;
  /** What a terminal printed so far. */
  readonly output: (terminalId: string) => Promise<string>;
  readonly probe: (port: number) => Promise<'open' | 'closed'>;
  readonly timers: Timers;
  readonly now: () => string;
  readonly notice: (message: Message) => void;
}

export async function startLaunchTerminals(
  terminals: readonly LaunchTerminal[],
  deps: LaunchTerminalsDeps,
): Promise<Outcome> {
  const opened = new Map<string, string>();
  let refused: Message | undefined;
  for (const terminal of terminals) {
    const result = await deps.open(terminal.name);
    if (result.ok) opened.set(terminal.name, result.terminalId);
    else refused ??= result.error;
  }
  const since = deps.now();
  for (const terminal of terminals) {
    const terminalId = opened.get(terminal.name);
    if (terminalId === undefined) continue;
    const type = () => {
      deps.write(terminalId, `${terminal.command}\r`);
    };
    const condition = terminal.waitFor;
    if (condition === undefined) {
      type();
      continue;
    }
    const look = async () => {
      const seen =
        condition.kind === 'port'
          ? { port: await deps.probe(condition.port) }
          : {
              output: (
                await deps.output(opened.get(condition.service) ?? '').catch(() => '')
              ).replace(ESCAPES, ''),
            };
      const decision = waitDecision(condition, seen, since, deps.now());
      if (decision.kind === 'wait') {
        deps.timers.set(() => void look(), WAIT_POLL_MS);
        return;
      }
      if (decision.kind === 'timeout') {
        deps.notice({
          key:
            decision.reason.code === 'port-closed'
              ? 'launch-set.waited-port-closed'
              : 'launch-set.waited-pattern-not-seen',
          params: { name: terminal.name, ...decision.reason.params },
        });
      }
      type();
    };
    deps.timers.set(() => void look(), WAIT_POLL_MS);
  }
  return refused === undefined ? { ok: true } : { ok: false, error: refused };
}
