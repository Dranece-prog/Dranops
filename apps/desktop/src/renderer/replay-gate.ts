// Puts a terminal's replay and its live output in order: output that arrives
// before the replay is held, and every batch is written once.

import type { TerminalReplay } from '../shared/contract.js';

export class ReplayGate {
  private seq: number | undefined;
  private held: { data: string; seq: number }[] = [];

  constructor(private readonly write: (data: string) => void) {}

  data(data: string, seq: number): void {
    if (this.seq === undefined) {
      this.held.push({ data, seq });
      return;
    }
    if (seq <= this.seq) return;
    this.seq = seq;
    this.write(data);
  }

  replay(replay: TerminalReplay | undefined): void {
    const held = this.held;
    this.held = [];
    if (replay === undefined) return;
    this.seq = replay.seq;
    if (replay.text !== '') this.write(replay.text);
    for (const h of held) this.data(h.data, h.seq);
  }
}
