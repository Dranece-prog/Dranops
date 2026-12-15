// What a terminal's output looks like on screen, as plain lines: the output is
// replayed into a terminal without display. A pseudo-console draws with cursor
// moves rather than line breaks, so removing its codes is not enough.

import headless from '@xterm/headless';

const { Terminal } = headless;

/** Lines kept: the end of the output is what matters. */
export const SCREEN_LINES = 300;

/** The height used when the one drawn for is not known. */
const DEFAULT_ROWS = 40;

export async function screenText(
  output: string,
  /**
   * The size the output was drawn for. The height counts too: a
   * pseudo-console places lines by row, so at another height they land on
   * other lines, cut and laid over each other.
   */
  size: { readonly cols: number; readonly rows?: number },
  maxLines: number = SCREEN_LINES,
): Promise<string> {
  const term = new Terminal({
    cols: Math.max(1, Math.floor(size.cols)),
    rows: Math.max(1, Math.floor(size.rows ?? DEFAULT_ROWS)),
    scrollback: maxLines + 40,
    allowProposedApi: true,
  });
  try {
    await new Promise<void>((resolve) => {
      term.write(output, resolve);
    });
    const buffer = term.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < buffer.length; row += 1) {
      const line = buffer.getLine(row);
      if (!line) continue;
      const text = line.translateToString(true);
      const previous = lines.pop();
      if (previous === undefined) lines.push(text);
      else if (line.isWrapped) lines.push(previous + text);
      else lines.push(previous, text);
    }
    while (lines[0]?.trim() === '') lines.shift();
    while (lines.at(-1)?.trim() === '') lines.pop();
    return lines
      .slice(-maxLines)
      .map((line) => line.trimEnd())
      .join('\r\n');
  } finally {
    term.dispose();
  }
}
