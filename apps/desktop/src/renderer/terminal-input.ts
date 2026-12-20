// What keys, pastes and dropped files become in a terminal. Pure, to be tested
// as tables; terminal-views.ts applies it.

export interface KeyPress {
  readonly key: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

export type KeyAction = 'copy' | 'paste' | 'newline' | 'search' | 'pass';

/**
 * Ctrl+C copies only when text is selected, else it is the program's interrupt.
 * On macOS the shortcuts use Cmd, and every Ctrl key goes to the program.
 */
export function keyAction(press: KeyPress, hasSelection: boolean, platform: string): KeyAction {
  const key = press.key.toLowerCase();
  if (key === 'enter' && press.shift && !press.ctrl && !press.alt && !press.meta) return 'newline';
  if (press.alt) return 'pass';
  if (platform === 'darwin') {
    if (!press.meta || press.ctrl) return 'pass';
    if (key === 'c') return 'copy';
    if (key === 'v') return 'paste';
    if (key === 'f') return 'search';
    return 'pass';
  }
  if (!press.ctrl || press.meta) return 'pass';
  if (key === 'c') return press.shift || hasSelection ? 'copy' : 'pass';
  if (key === 'v') return 'paste';
  if (key === 'f' && press.shift) return 'search';
  return 'pass';
}

/**
 * The app's own shortcuts, taken before a terminal sees the key: the palette
 * (Ctrl+K) and the settings (Ctrl+,), with Cmd on macOS, where Ctrl+K stays
 * the terminal's (it cuts to the end of the line).
 */
export function appShortcut(press: KeyPress, platform: string): 'palette' | 'settings' | undefined {
  if (press.shift || press.alt) return undefined;
  const held = platform === 'darwin' ? press.meta && !press.ctrl : press.ctrl && !press.meta;
  if (!held) return undefined;
  const key = press.key.toLowerCase();
  if (key === 'k') return 'palette';
  if (key === ',') return 'settings';
  return undefined;
}

/** A line break that the agent takes as a new line in its input, not as "send". */
export const NEWLINE = '\x1b\r';

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/**
 * Pasted text, as one write: line breaks become Enter, and when the program
 * asked for bracketed paste the text is wrapped so it arrives as one paste.
 */
export function pasteData(text: string, bracketed: boolean): string {
  const lines = text.replace(/\r?\n/g, '\r');
  if (!bracketed) return lines;
  // An escape inside the text could close the bracket and run what follows.
  return `${PASTE_START}${lines.split('\x1b').join('')}${PASTE_END}`;
}

const SAFE = /^[\w@%+=:,./\\-]+$/;

function windowsToLinux(path: string): string {
  const unc = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(\\.*)?$/i.exec(path);
  if (unc) return (unc[1] ?? '\\').replace(/\\/g, '/');
  const drive = /^([a-z]):\\?(.*)$/i.exec(path);
  if (drive?.[1] !== undefined) {
    const rest = (drive[2] ?? '').replace(/\\/g, '/');
    return `/mnt/${drive[1].toLowerCase()}/${rest}`;
  }
  return path.replace(/\\/g, '/');
}

/** Dropped files, as paths the terminal's side can use, quoted when needed. */
export function dropText(paths: readonly string[], wsl: boolean): string {
  const quoted = paths.map((path) => {
    if (wsl) {
      const linux = windowsToLinux(path);
      return SAFE.test(linux) ? linux : `'${linux.replace(/'/g, "'\\''")}'`;
    }
    return SAFE.test(path) ? path : `"${path}"`;
  });
  return quoted.map((p) => `${p} `).join('');
}
