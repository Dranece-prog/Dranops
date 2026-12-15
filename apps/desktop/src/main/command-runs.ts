// The commands a support session proposed, once the user runs them: each is
// typed between two marks in its server's SSH terminal, or, for a local one,
// in a terminal in the session's own folder; its output and exit
// code read back from the screen, and sent to the session through the secret
// filter when the user asks. A capture that cannot be read is reported, never
// guessed. What is sent stays in memory; the session reads it with
// read_result, after a line at its prompt says it is there.

import {
  captureLine,
  filterForAgent,
  readCapture,
  type CaptureShell,
  type Card,
} from '@dranops/core';

import type { Message, RunView, SendOutcome } from '../shared/contract.js';
import type { MessageKey } from '../shared/i18n.js';

export interface CommandRunsDeps {
  /** The SSH terminal of a session's server, opened when it was not: `opened` then. */
  readonly sshTerminal: (
    key: string,
    server: string,
  ) => Promise<{ readonly terminalId: string; readonly opened: boolean } | undefined>;
  /** A terminal in a session's own folder, opened when there was none, and the shell it runs. */
  readonly localTerminal: (key: string) => Promise<
    | {
        readonly terminalId: string;
        readonly opened: boolean;
        readonly shell: CaptureShell;
      }
    | undefined
  >;
  readonly write: (terminalId: string, data: string) => void;
  /** A terminal's lines as its screen shows them, wrapped lines joined. */
  readonly screen: (terminalId: string) => Promise<readonly string[] | undefined>;
  readonly newCaptureId: () => string;
  readonly newSentId: () => string;
}

interface Run {
  readonly card: string;
  readonly instanceId: string;
  readonly terminalId: string;
  readonly captureId: string;
  /** Undefined for a local command. */
  readonly server?: string;
  readonly command: string;
  readonly writes: boolean;
  sent?: RunView['sent'];
}

interface Sent {
  readonly id: string;
  readonly instanceId: string;
  readonly server?: string;
  readonly exitCode?: number;
  readonly text: string;
  delivered: boolean;
}

const refused = (key: MessageKey, params?: Record<string, string>) =>
  ({ ok: false, error: params === undefined ? { key } : { key, params } }) as const;

export class CommandRuns {
  private readonly runs = new Map<string, Run>();
  private readonly sent = new Map<string, Sent>();

  constructor(private readonly deps: CommandRunsDeps) {}

  /** Types a waiting command card's command in its server's terminal. */
  async run(
    card: Card,
    key: string,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: Message }> {
    const command = card.proposal.command;
    const server = card.proposal.server;
    if (
      card.kind !== 'command' ||
      card.state !== 'waiting' ||
      card.instanceId === undefined ||
      typeof command !== 'string'
    ) {
      return refused('error.gone');
    }
    let terminalId: string;
    let shell: CaptureShell = 'posix';
    if (typeof server === 'string') {
      const terminal = await this.deps.sshTerminal(key, server);
      if (terminal === undefined) return refused('support.no-terminal', { server });
      // A terminal just opened asks for a host key or a password: nothing is typed in it.
      if (terminal.opened) return refused('support.terminal-opened', { server });
      terminalId = terminal.terminalId;
    } else {
      const terminal = await this.deps.localTerminal(key);
      if (terminal === undefined) return refused('error.gone');
      // A shell just started has no prompt yet: what is typed now could be lost.
      if (terminal.opened) return refused('support.local-opened');
      terminalId = terminal.terminalId;
      shell = terminal.shell;
    }
    const captureId = this.deps.newCaptureId();
    this.deps.write(terminalId, `${captureLine(command, captureId, shell)}\r`);
    this.runs.set(card.id, {
      card: card.id,
      instanceId: card.instanceId,
      terminalId,
      captureId,
      ...(typeof server === 'string' ? { server } : {}),
      command,
      writes: card.proposal.class !== 'read',
    });
    return { ok: true };
  }

  /** Reads a run's output and exit code, filters it, and keeps it for its session. */
  async send(cardId: string, filtered: boolean): Promise<SendOutcome> {
    const run = this.runs.get(cardId);
    if (!run) return refused('error.gone');
    const capture = readCapture((await this.deps.screen(run.terminalId)) ?? [], run.captureId);
    if (capture.state === 'running') return refused('support.still-running');
    if (capture.state === 'lost') return refused('support.capture-lost');
    const result = filterForAgent(`$ ${run.command}\n${capture.output}`, filtered);
    // The report counts the lines of the output, the command line apart.
    const masked = result.masked
      .filter((m) => m.line > 1)
      .map((m) => ({ kind: m.kind, line: m.line - 1 }));
    this.sent.set(cardId, {
      id: cardId,
      instanceId: run.instanceId,
      ...(run.server !== undefined ? { server: run.server } : {}),
      exitCode: capture.exitCode,
      text: `${run.server !== undefined ? `On ${run.server}` : 'In the session’s folder'}, exit code ${String(capture.exitCode)}:\n${result.text}`,
      delivered: false,
    });
    run.sent = { exitCode: capture.exitCode, masked, filtered: result.filtered };
    return { ok: true, masked, filtered: result.filtered };
  }

  /**
   * Text the user selected in a terminal of a session, a server's or a local
   * one (no server then), filtered and kept for the session.
   */
  sendText(
    instanceId: string,
    server: string | undefined,
    text: string,
    filtered: boolean,
  ): SendOutcome & { readonly id?: string } {
    if (text.trim() === '') return refused('support.nothing-selected');
    const result = filterForAgent(text, filtered);
    const id = this.deps.newSentId();
    this.sent.set(id, {
      id,
      instanceId,
      ...(server !== undefined ? { server } : {}),
      text: `Selected in ${server !== undefined ? `the terminal of ${server}` : 'a local terminal of the session'}:\n${result.text}`,
      delivered: false,
    });
    const masked = result.masked.map((m) => ({ kind: m.kind, line: m.line }));
    return { ok: true, id, masked, filtered: result.filtered };
  }

  /** What was sent to a session, for its read_result; nothing of another session's. */
  read(id: string, instanceId: string): string | undefined {
    const sent = this.sent.get(id);
    return sent?.instanceId === instanceId ? sent.text : undefined;
  }

  /** The runs of a session, oldest first. */
  views(instanceId: string): RunView[] {
    return [...this.runs.values()]
      .filter((r) => r.instanceId === instanceId)
      .map((r) => ({
        card: r.card,
        ...(r.server !== undefined ? { server: r.server } : {}),
        command: r.command,
        writes: r.writes,
        ...(r.sent !== undefined ? { sent: r.sent } : {}),
      }));
  }

  /** What is still to announce, for the sessions that can take a line now. */
  due(ready: (instanceId: string) => boolean): {
    readonly instanceId: string;
    readonly sent: { readonly id: string; readonly exitCode?: number; readonly server?: string };
  }[] {
    return [...this.sent.values()]
      .filter((s) => !s.delivered && ready(s.instanceId))
      .map((s) => ({
        instanceId: s.instanceId,
        sent: {
          id: s.id,
          ...(s.exitCode !== undefined ? { exitCode: s.exitCode } : {}),
          ...(s.server !== undefined ? { server: s.server } : {}),
        },
      }));
  }

  delivered(id: string): void {
    const sent = this.sent.get(id);
    if (sent) sent.delivered = true;
  }
}
