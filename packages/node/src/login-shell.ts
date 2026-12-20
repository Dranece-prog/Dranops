// An application started from the macOS Dock (or a desktop launcher) does not
// get the PATH the user's shell builds: the agent CLI, node and gh installed
// by Homebrew or a version manager are not found. Nor does it get a locale, so
// terminals would not take UTF-8. The user's login shell is asked once.

import { execRunner, type Runner } from './git.js';

/** Printed before the variables, so what the shell's start-up files print is skipped. */
export const LOGIN_ENV_MARK = '__DRANOPS_LOGIN_ENV__';

/** What is taken from the login shell; nothing else of its environment. */
const TAKEN = /^(PATH|LANG|LC_[A-Z]+)$/;

const LOCALE = /^(LANG|LC_ALL|LC_CTYPE)$/;

/**
 * The variables the user's login shell sets that the app takes; undefined when
 * there is no shell, it failed, or it took too long.
 */
export async function loginShellEnvironment(
  shell: string | undefined,
  run: Runner = execRunner,
): Promise<Record<string, string> | undefined> {
  if (shell === undefined || shell === '') return undefined;
  const out = await run(
    shell,
    ['-i', '-l', '-c', `printf '%s' '${LOGIN_ENV_MARK}'; /usr/bin/env -0`],
    { timeoutMs: 10_000 },
  );
  if (out === undefined) return undefined;
  const at = out.indexOf(LOGIN_ENV_MARK);
  if (at < 0) return undefined;
  const vars: Record<string, string> = {};
  for (const entry of out.slice(at + LOGIN_ENV_MARK.length).split('\0')) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const name = entry.slice(0, eq);
    if (TAKEN.test(name)) vars[name] = entry.slice(eq + 1);
  }
  return vars;
}

/**
 * This process's environment with the login shell's PATH and locale; with
 * UTF-8 asked for when no locale is set at all.
 */
export function withLoginEnvironment(
  own: Readonly<Record<string, string | undefined>>,
  login: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(own)) if (value !== undefined) env[name] = value;
  for (const [name, value] of Object.entries(login ?? {})) {
    if (TAKEN.test(name) && value !== '') env[name] = value;
  }
  if (!Object.keys(env).some((name) => LOCALE.test(name))) env.LANG = 'en_US.UTF-8';
  return env;
}
