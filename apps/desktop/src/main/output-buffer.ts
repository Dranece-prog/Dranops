// What a terminal printed, kept up to a size, to draw it again when its view is
// opened. The oldest output goes first, and the replay always starts at a clean
// point: a line start when there is one, never inside a character or an escape
// sequence.

const ESC = '\x1b';
/** How far back to look for an escape sequence the cut could fall into. */
const SEQUENCE_LOOKBACK = 64;
/** How far ahead a line end may be to start the replay there. */
const LINE_LOOKAHEAD = 4096;

/** Where an escape sequence starting at `start` ends (exclusive); undefined if not ended. */
function sequenceEnd(text: string, start: number): number | undefined {
  const kind = text[start + 1];
  if (kind === '[') {
    // CSI: parameters, then one final byte from @ to ~.
    for (let i = start + 2; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code >= 0x40 && code <= 0x7e) return i + 1;
    }
    return undefined;
  }
  if (kind === ']' || kind === 'P' || kind === '_') {
    // OSC, DCS, APC: ended by BEL or by ESC \.
    for (let i = start + 2; i < text.length; i += 1) {
      if (text[i] === '\x07') return i + 1;
      if (text[i] === ESC && text[i + 1] === '\\') return i + 2;
    }
    return undefined;
  }
  return kind === undefined ? undefined : start + 2;
}

/** The first clean place at or after `cut` to start a replay from. */
function cleanStart(text: string, cut: number): number {
  let at = cut;
  // A full-screen program draws with cursor moves and few line ends: going to
  // the next one could drop nearly everything.
  const newline = text.indexOf('\n', at);
  if (newline >= 0 && newline - at < LINE_LOOKAHEAD) return newline + 1;
  // A low surrogate belongs to the character before it.
  const code = text.charCodeAt(at);
  if (code >= 0xdc00 && code <= 0xdfff) at += 1;
  const from = Math.max(0, at - SEQUENCE_LOOKBACK);
  const escape = text.lastIndexOf(ESC, at - 1);
  if (escape >= from) {
    const end = sequenceEnd(text, escape);
    if (end === undefined) return text.length;
    if (end > at) at = end;
  }
  return at;
}

export class OutputBuffer {
  private chunks: string[] = [];
  private size = 0;

  constructor(private readonly cap: number) {}

  append(chunk: string): void {
    if (chunk === '') return;
    this.chunks.push(chunk);
    this.size += chunk.length;
    // Trimmed with some slack, so a busy terminal is not copied on every write.
    if (this.size > this.cap + this.cap / 4) this.trim();
  }

  text(): string {
    if (this.size > this.cap) this.trim();
    if (this.chunks.length > 1) this.chunks = [this.chunks.join('')];
    return this.chunks[0] ?? '';
  }

  private trim(): void {
    // Whole chunks that are entirely too old go without being copied.
    while (this.chunks.length > 1 && this.size - (this.chunks[0]?.length ?? 0) >= this.cap) {
      this.size -= this.chunks.shift()?.length ?? 0;
    }
    const all = this.chunks.join('');
    const kept = all.slice(cleanStart(all, Math.max(0, all.length - this.cap)));
    this.chunks = kept === '' ? [] : [kept];
    this.size = kept.length;
  }

  clear(): void {
    this.chunks = [];
    this.size = 0;
  }
}
