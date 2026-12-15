// The app's terminals as the main process sees them: real pseudo-terminals in
// the utility process, or, in demo mode, scripted ones that start nothing.

import type { TerminalReplay } from '../shared/contract.js';
import type { HostEvent, TerminalSpec } from './pty-host.js';

export interface Terminals {
  open(id: string, spec: TerminalSpec): Promise<{ ok: true } | { ok: false; error: string }>;
  replay(id: string): Promise<TerminalReplay | undefined>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): void;
  isOpen(id: string): boolean;
  shutdown(): void;
}

/**
 * Demo terminals: they print the text given for them and echo what is typed,
 * answering each line with a fixed sentence. No process of any kind.
 */
export function demoTerminals(
  emit: (event: HostEvent) => void,
  /** What the demo answers to a typed line, when it has an answer. */
  respond: (line: string) => string | undefined = () => undefined,
): Terminals & {
  /** The opening text of the next terminal opened with this id. */
  script(id: string, text: string): void;
} {
  const scripts = new Map<string, string>();
  const open = new Map<
    string,
    { text: string; seq: number; line: string; cols: number; rows: number }
  >();

  function say(id: string, data: string): void {
    const t = open.get(id);
    if (!t) return;
    t.seq += 1;
    t.text += data;
    emit({ type: 'data', id, data, seq: t.seq });
  }

  return {
    script(id, text) {
      scripts.set(id, text);
    },
    open(id, spec) {
      if (open.has(id))
        return Promise.resolve({ ok: false, error: `Terminal ${id} is already open.` });
      open.set(id, { text: '', seq: 0, line: '', cols: spec.cols, rows: spec.rows });
      say(id, scripts.get(id) ?? '> ');
      return Promise.resolve({ ok: true });
    },
    replay(id) {
      const t = open.get(id);
      return Promise.resolve(
        t ? { text: t.text, seq: t.seq, cols: t.cols, rows: t.rows } : undefined,
      );
    },
    write(id, data) {
      const t = open.get(id);
      if (!t) return;
      for (const ch of data) {
        if (ch === '\r') {
          const line = t.line;
          t.line = '';
          const answer = line === '' ? '' : (respond(line) ?? 'Demo mode: nothing runs here.\r\n');
          say(id, `\r\n${answer}> `);
        } else if (ch === '\x7f') {
          if (t.line !== '') {
            t.line = t.line.slice(0, -1);
            say(id, '\b \b');
          }
        } else if (ch >= ' ') {
          t.line += ch;
          say(id, ch);
        }
      }
    },
    resize() {
      // Nothing is drawn to a size here.
    },
    close(id) {
      open.delete(id);
    },
    isOpen(id) {
      return open.has(id);
    },
    shutdown() {
      open.clear();
    },
  };
}
