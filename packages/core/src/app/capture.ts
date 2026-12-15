// Capturing what a command printed and how it ended, in a terminal the user
// sees: the command is typed between two marks, and the screen is read up to
// the second one, which carries the exit code. A capture that cannot be read
// says so; it is never guessed (docs/validation/v11.md).

const BEGIN = 'DRANOPS-BEGIN';
const END = 'DRANOPS-END';

/**
 * The line to type for a command, in a POSIX shell (bash, sh, zsh). The marks
 * are printed from pieces, so the echo of the typed line never holds one.
 */
export function captureLine(command: string, id: string): string {
  if (!/^[a-z0-9]+$/.test(id)) throw new Error(`Not a capture id: ${id}`);
  // A trailing separator would leave two in a row, which a shell refuses.
  const body = command.trim().replace(/;+$/, '').trimEnd();
  const background = /[^&]&$/.test(body);
  return `printf '=%s=%s=\\n' ${BEGIN} ${id}; ${body}${background ? ' ' : '; '}printf '\\n=%s=%s=%s=\\n' ${END} ${id} "$?"`;
}

export type Capture =
  /** The end mark has not come yet. */
  | { readonly state: 'running' }
  | { readonly state: 'done'; readonly output: string; readonly exitCode: number }
  /** The command ended, but its start is no longer on the screen that was kept. */
  | { readonly state: 'lost'; readonly exitCode: number };

/** Reads a capture from the lines a terminal shows, wrapped lines joined. */
export function readCapture(lines: readonly string[], id: string): Capture {
  const endPattern = new RegExp(`^=${END}=${id}=(\\d+)=$`);
  let end = -1;
  let exitCode = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const match = endPattern.exec(lines[i] ?? '');
    if (match) {
      end = i;
      exitCode = Number(match[1]);
      break;
    }
  }
  if (end === -1) return { state: 'running' };
  const begin = lines.lastIndexOf(`=${BEGIN}=${id}=`, end);
  if (begin === -1) return { state: 'lost', exitCode };
  const output = lines.slice(begin + 1, end);
  // The end mark starts on a line of its own: the break printed for it.
  if (output.at(-1) === '') output.pop();
  return { state: 'done', output: output.join('\n'), exitCode };
}
