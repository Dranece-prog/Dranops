import { parseArgs } from 'node:util';

import {
  DEFAULT_SETTINGS,
  LANGUAGES,
  parseLanguage,
  settingsSpec,
  type Settings,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, UsageError, type Context } from '../context.js';

export const CONFIG_USAGE = [`dranops config [language <${LANGUAGES.join('|')}>]`];

export async function loadSettings(ctx: Context): Promise<Settings> {
  const [stored] = await loadOrFail(ctx.store, settingsSpec);
  return stored ?? DEFAULT_SETTINGS;
}

export async function configCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [name, value] = positionals;
  const settings = await loadSettings(ctx);
  if (name === undefined) {
    ctx.io.out(`language  ${settings.language}`);
    return;
  }
  if (name !== 'language') throw new UsageError(`unknown setting "${name}"`);
  if (value === undefined) {
    ctx.io.out(`language  ${settings.language}`);
    return;
  }
  const language = parseLanguage(value);
  if (language === undefined) {
    throw new CommandError(`Unknown language "${value}": use ${LANGUAGES.join(' or ')}.`);
  }
  await updateOrFail(ctx.store, settingsSpec, ([stored]) => [
    { ...(stored ?? DEFAULT_SETTINGS), language },
  ]);
  ctx.io.out(`language  ${language}`);
}
