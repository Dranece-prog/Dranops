// The programs the app runs in its terminals: shells for an instance, and the
// command line for its session. Each shell is made to report its folder after
// every command (OSC 9;9 for PowerShell, OSC 7 for bash), so it can be reopened
// there after a restart.

import type { Environment } from '@dranops/core';

export interface Program {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface ShellHost {
  readonly platform: NodeJS.Platform;
  /** PowerShell 7, when installed. */
  readonly pwsh?: string;
  /** `$SHELL` outside Windows. */
  readonly shell?: string;
  /** A Windows folder to start `wsl.exe` from. */
  readonly home?: string;
}

/** Wraps the user's PowerShell prompt so it first reports the folder. */
const POWERSHELL_HOOK = [
  '$__dranopsPrompt = $function:prompt;',
  'function global:prompt {',
  '$location = $executionContext.SessionState.Path.CurrentLocation;',
  '$text = & $__dranopsPrompt;',
  "if ($location.Provider.Name -eq 'FileSystem') {",
  '"$([char]27)]9;9;$($location.ProviderPath)$([char]27)\\" + $text',
  '} else { $text } }',
].join(' ');

const BASH_REPORT = 'printf "\\033]7;file://%s%s\\033\\\\" "$HOSTNAME" "$PWD"';

/** bash with the user's own startup file, then the folder report added to its prompt. */
const BASH_WITH_REPORT = [
  'exec bash --rcfile <(',
  '[ -f ~/.bashrc ] && cat ~/.bashrc;',
  `printf '%s\\n' '__dranops_cwd() { ${BASH_REPORT}; }'`,
  `'PROMPT_COMMAND="__dranops_cwd\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"'`,
  ')',
].join(' ');

export function shellProgram(environment: Environment, cwd: string, host: ShellHost): Program {
  if (environment.kind === 'wsl') {
    return {
      file: 'wsl.exe',
      args: ['-d', environment.distro, '--cd', cwd, '--exec', 'bash', '-c', BASH_WITH_REPORT],
      cwd: host.home ?? 'C:\\',
    };
  }
  if (host.platform === 'win32') {
    return {
      file: host.pwsh ?? 'powershell.exe',
      args: ['-NoLogo', '-NoExit', '-Command', POWERSHELL_HOOK],
      cwd,
    };
  }
  return { file: host.shell ?? '/bin/bash', args: [], cwd, env: { PROMPT_COMMAND: BASH_REPORT } };
}

const ST = '(?:\\x07|\\x1b\\\\)';
const OSC_9_9 = new RegExp(`\\x1b\\]9;9;([^\\x07\\x1b]*)${ST}`, 'g');
const OSC_7 = new RegExp(`\\x1b\\]7;file://[^/\\x07\\x1b]*([^\\x07\\x1b]*)${ST}`, 'g');

/** The last folder a shell reported in this output, if any. */
export function cwdFromOutput(output: string): string | undefined {
  let found: { at: number; path: string } | undefined;
  for (const m of output.matchAll(OSC_9_9)) found = { at: m.index, path: m[1] ?? '' };
  for (const m of output.matchAll(OSC_7)) {
    if (found && found.at > m.index) continue;
    let path = m[1] ?? '';
    try {
      path = decodeURIComponent(path);
    } catch {
      // A raw path with a lone % stays as it is.
    }
    found = { at: m.index, path };
  }
  return found?.path === '' ? undefined : found?.path;
}

// Escape sequences: OSC (to BEL or ESC \), CSI, then any other two-byte one.
const SEQUENCES = new RegExp(
  `\\x1b\\][^\\x07\\x1b]*${ST}|\\x1b\\[[0-?]*[ -/]*[@-~]|\\x1b[@-Z\\\\-_]`,
  'g',
);

/** Output as plain text: colours, titles and cursor moves removed. */
export function plainTail(output: string): string {
  return output.replace(SEQUENCES, '');
}

export type Launch =
  | {
      readonly kind: 'start';
      readonly id: string;
      readonly project?: string;
      readonly ticket?: string;
      readonly prompt?: string;
    }
  | { readonly kind: 'resume'; readonly id: string };

/** The command line's arguments for a session terminal. */
export function launchArgs(cli: string, launch: Launch): string[] {
  if (launch.kind === 'resume') return [cli, 'resume', launch.id];
  return [
    cli,
    'start',
    '--id',
    launch.id,
    ...(launch.project !== undefined ? ['--project', launch.project] : []),
    ...(launch.ticket !== undefined ? ['--ticket', launch.ticket] : []),
    ...(launch.prompt !== undefined ? ['--prompt', launch.prompt] : []),
  ];
}
