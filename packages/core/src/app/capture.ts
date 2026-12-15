// Capturing what a command printed and how it ended, in a terminal the user
// sees: the command is typed between two marks, and the screen is read up to
// the second one, which carries the exit code. A capture that cannot be read
// says so; it is never guessed (docs/validation/v11.md).

const BEGIN = 'DRANOPS-BEGIN';
const END = 'DRANOPS-END';

/** The shells a command is typed in: POSIX ones (bash, sh, zsh), or PowerShell. */
export type CaptureShell = 'posix' | 'powershell';

/**
 * The line to type for a command. The marks are printed from pieces, so the
 * echo of the typed line never holds one.
 */
export function captureLine(command: string, id: string, shell: CaptureShell = 'posix'): string {
  if (!/^[a-z0-9]+$/.test(id)) throw new Error(`Not a capture id: ${id}`);
  if (shell === 'powershell') return powershellLine(command.trim(), id);
  // A trailing separator would leave two in a row, which a shell refuses.
  const body = command.trim().replace(/;+$/, '').trimEnd();
  const background = /[^&]&$/.test(body);
  return `printf '=%s=%s=\\n' ${BEGIN} ${id}; ${body}${background ? ' ' : '; '}printf '\\n=%s=%s=%s=\\n' ${END} ${id} "$?"`;
}

/**
 * In PowerShell (7, and Windows PowerShell 5.1): the output goes through
 * Out-Host, else a table shows after the end mark; an exception or an error
 * written by a cmdlet ends with 1, a program with its own exit code.
 */
function powershellLine(command: string, id: string): string {
  return [
    '$global:LASTEXITCODE = 0',
    '$dranopsOk = $true',
    '$Error.Clear()',
    `Write-Host ('={0}={1}=' -f '${BEGIN}','${id}')`,
    `try { & { ${command} } | Out-Host; $dranopsOk = $Error.Count -eq 0 } catch { $dranopsOk = $false; Write-Host $_ }`,
    '$dranopsCode = if ($LASTEXITCODE) { $LASTEXITCODE } elseif ($dranopsOk) { 0 } else { 1 }',
    "Write-Host ''",
    `Write-Host ('={0}={1}={2}=' -f '${END}','${id}',$dranopsCode)`,
  ].join('; ');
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
