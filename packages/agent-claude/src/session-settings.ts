export interface SessionSettingsInput {
  /** Absolute paths, as seen by the agent CLI. */
  readonly node: string;
  readonly eventScript: string;
  readonly statusScript: string;
  readonly dataFolder: string;
  /** The user's own status-line command, run and shown by ours. */
  readonly userStatusLine?: string;
  /** Shell the agent CLI uses for commands on Windows, to run the user's line the same way. */
  readonly bash?: string;
}

/** Quoted for a POSIX shell (Git Bash on Windows), with forward slashes. */
function quote(value: string): string {
  return `'${value.replaceAll('\\', '/').replaceAll("'", `'\\''`)}'`;
}

// Frequent events run in the background so they never slow a tool call; the ones
// that end a wait or a turn block, so they are not lost when the process exits.
const BACKGROUND = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
];
const BLOCKING = ['Notification', 'Stop', 'SessionEnd'];

/** The settings Dranops passes with `--settings`; the user's own are never edited. */
export function sessionSettings(input: SessionSettingsInput): object {
  const run = (script: string, ...args: string[]) =>
    [input.node, script, ...args].map(quote).join(' ');
  const command = run(input.eventScript, input.dataFolder);
  const hook = (async: boolean) => [
    { matcher: '', hooks: [{ type: 'command', command, ...(async ? { async: true } : {}) }] },
  ];
  const status = [input.dataFolder];
  if (input.userStatusLine !== undefined) {
    status.push(Buffer.from(input.userStatusLine, 'utf8').toString('base64'));
    if (input.bash !== undefined) status.push(input.bash);
  }
  return {
    hooks: Object.fromEntries([
      ...BACKGROUND.map((event) => [event, hook(true)] as const),
      ...BLOCKING.map((event) => [event, hook(false)] as const),
    ]),
    statusLine: { type: 'command', command: run(input.statusScript, ...status) },
  };
}

/**
 * The user's status-line command, from the settings texts given from the least to
 * the most specific (user, project, local project): the last one wins.
 */
export function userStatusLine(settingsTexts: readonly (string | undefined)[]): string | undefined {
  let found: string | undefined;
  for (const text of settingsTexts) {
    if (text === undefined) continue;
    try {
      const value = JSON.parse(text) as { statusLine?: { type?: unknown; command?: unknown } };
      const line = value.statusLine;
      if (line?.type === 'command' && typeof line.command === 'string') found = line.command;
    } catch {
      // The agent CLI reports its own broken settings.
    }
  }
  return found;
}
