// The programs the app runs in its terminals: shells for an instance, and the
// command line for its session. Each shell is made to report its folder after
// every command (OSC 9;9 for PowerShell, OSC 7 for bash and zsh), so it can be reopened
// there after a restart.

import type { CaptureShell, Environment } from '@dranops/core';

import type { LaunchChoice } from '../shared/contract.js';
import { commandArgs } from './launch-choice.js';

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
  /** The variables Windows already passes into a distribution. */
  readonly wslenv?: string;
  /** Where `ZSH_STARTUP_FILES` were written, for zsh to start from. */
  readonly zdotdir?: string;
  /** The user's own `ZDOTDIR`, when set: their startup files are read there. */
  readonly userZdotdir?: string;
}

/**
 * zsh reads no PROMPT_COMMAND: it is started with these files as its own
 * (ZDOTDIR), which read the user's from their folder, then report the folder
 * before each prompt. After them, ZDOTDIR is the user's again.
 */
export const ZSH_STARTUP_FILES: Readonly<Record<string, string>> = {
  '.zshenv': [
    '__dranops_zdotdir="$ZDOTDIR"',
    'ZDOTDIR="${DRANOPS_USER_ZDOTDIR:-$HOME}"',
    '[ -f "$ZDOTDIR/.zshenv" ] && . "$ZDOTDIR/.zshenv"',
    // A ~/.zshenv may move the user's files elsewhere: the next ones are read there.
    'export DRANOPS_USER_ZDOTDIR="$ZDOTDIR"',
    'ZDOTDIR="$__dranops_zdotdir"',
    'unset __dranops_zdotdir',
    '',
  ].join('\n'),
  '.zshrc': [
    'ZDOTDIR="${DRANOPS_USER_ZDOTDIR:-$HOME}"',
    'unset DRANOPS_USER_ZDOTDIR',
    '[ -f "$ZDOTDIR/.zshrc" ] && . "$ZDOTDIR/.zshrc"',
    `__dranops_cwd() { printf '\\033]7;file://%s%s\\033\\\\' "$HOST" "$PWD"; }`,
    'precmd_functions+=(__dranops_cwd)',
    '',
  ].join('\n'),
};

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
  const file = host.shell ?? '/bin/bash';
  if (host.zdotdir !== undefined && /(^|\/)zsh$/.test(file)) {
    return {
      file,
      args: [],
      cwd,
      env: {
        ZDOTDIR: host.zdotdir,
        ...(host.userZdotdir !== undefined ? { DRANOPS_USER_ZDOTDIR: host.userZdotdir } : {}),
      },
    };
  }
  return { file, args: [], cwd, env: { PROMPT_COMMAND: BASH_REPORT } };
}

/**
 * An SSH terminal: the user's own OpenSSH, with their configuration and keys
 * on that side, connecting to a server. The server was checked as one
 * destination `ssh` takes, so it is never read as an option.
 */
export function sshProgram(environment: Environment, server: string, host: ShellHost): Program {
  if (environment.kind === 'wsl') {
    return {
      file: 'wsl.exe',
      args: ['-d', environment.distro, '--cd', '~', '--exec', 'ssh', server],
      cwd: host.home ?? 'C:\\',
    };
  }
  return {
    file: host.platform === 'win32' ? 'ssh.exe' : 'ssh',
    args: [server],
    cwd: host.home ?? (host.platform === 'win32' ? 'C:\\' : '/'),
  };
}

/** Where a service runs: its side, and its folder there. */
export interface ServicePlace {
  readonly environment: Environment;
  readonly cwd: string;
}

/**
 * A service's command, run by the shell of its side. Its variables go into
 * the process's environment, never on its command line; into a distribution
 * through WSLENV, which names the variables Windows passes on.
 */
export function serviceProgram(
  run: {
    readonly command: string;
    readonly place: ServicePlace;
    readonly env: Readonly<Record<string, string>>;
  },
  host: ShellHost,
): Program {
  const { command, place, env } = run;
  if (place.environment.kind === 'wsl') {
    const names = Object.keys(env);
    const shared = (host.wslenv ?? '').split(':').filter((v) => v !== '');
    return {
      file: 'wsl.exe',
      args: ['-d', place.environment.distro, '--cd', place.cwd, '--exec', 'bash', '-lc', command],
      cwd: host.home ?? 'C:\\',
      env: names.length > 0 ? { ...env, WSLENV: [...shared, ...names].join(':') } : { ...env },
    };
  }
  if (host.platform === 'win32') {
    return {
      file: host.pwsh ?? 'powershell.exe',
      args: ['-NoLogo', '-Command', command],
      cwd: place.cwd,
      env: { ...env },
    };
  }
  return {
    file: host.shell ?? '/bin/bash',
    args: ['-lc', command],
    cwd: place.cwd,
    env: { ...env },
  };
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

export type Launch =
  | ({ readonly kind: 'start'; readonly id: string } & LaunchChoice)
  | { readonly kind: 'resume'; readonly id: string }
  /** The workflow from where it is: the next step, as the session resumed. */
  | { readonly kind: 'step'; readonly id: string };

/** The command line's arguments for a session terminal. */
export function launchArgs(cli: string, launch: Launch): string[] {
  if (launch.kind === 'resume') return [cli, 'resume', launch.id];
  if (launch.kind === 'step') return [cli, 'step', launch.id];
  return [cli, ...commandArgs(launch.id, launch)];
}

/**
 * The shell a local terminal runs, for the line a command is typed in: bash
 * in a distribution, PowerShell on Windows, the user's POSIX shell elsewhere.
 */
export function captureShell(side: string, platform: NodeJS.Platform): CaptureShell {
  if (side.startsWith('wsl:')) return 'posix';
  return platform === 'win32' ? 'powershell' : 'posix';
}
