import { parseArgs } from 'node:util';

import {
  DEFAULT_SETTINGS,
  formatEnvironment,
  HOST,
  LANGUAGES,
  parseEnvironment,
  parseLanguage,
  settingsSpec,
  type Settings,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, UsageError, type Context } from '../context.js';
import { folderExists } from './instances.js';

export const CONFIG_USAGE = [
  `dranops config [language <${LANGUAGES.join('|')}>]`,
  'dranops config support-template <folder> [--environment host|wsl:<distro>] [--prepare <command>]',
  'dranops config support-template --clear',
];

export async function loadSettings(ctx: Context): Promise<Settings> {
  const [stored] = await loadOrFail(ctx.store, settingsSpec);
  return stored ?? DEFAULT_SETTINGS;
}

function templateLine(settings: Settings): string {
  const template = settings.supportTemplate;
  if (template === undefined) {
    return 'support-template  none: support sessions start in an empty folder';
  }
  const prepared = template.prepare !== undefined ? `, prepared by ${template.prepare}` : '';
  return `support-template  ${template.path} (${formatEnvironment(template.environment)})${prepared}`;
}

async function save(ctx: Context, change: (settings: Settings) => Settings): Promise<Settings> {
  let saved: Settings = DEFAULT_SETTINGS;
  await updateOrFail(ctx.store, settingsSpec, ([stored]) => {
    saved = change(stored ?? DEFAULT_SETTINGS);
    return [saved];
  });
  return saved;
}

/** The folder support sessions are cloned from: the root of a repository, on one side. */
async function supportTemplate(args: readonly string[], ctx: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      environment: { type: 'string' },
      prepare: { type: 'string' },
      clear: { type: 'boolean', default: false },
    },
  });
  if (values.clear) {
    const cleared = await save(ctx, (settings) => ({ language: settings.language }));
    ctx.io.out(templateLine(cleared));
    return;
  }
  const [given] = positionals;
  if (given === undefined) {
    ctx.io.out(templateLine(await loadSettings(ctx)));
    return;
  }
  const environment =
    values.environment === undefined ? HOST : parseEnvironment(values.environment);
  if (environment === undefined) {
    throw new CommandError(
      `Unknown environment "${values.environment ?? ''}": use host or wsl:<distro>.`,
    );
  }
  // Like a project's: a stopped distribution is not started to look at the folder.
  if (environment.kind === 'wsl' && !(await ctx.runningDistros()).includes(environment.distro)) {
    throw new CommandError(
      `The WSL distribution "${environment.distro}" is not running. Start it (wsl -d ${environment.distro}) and try again.`,
    );
  }
  // A folder of the host is resolved from here; one in a distribution is given as it is there.
  const folder =
    environment.kind === 'host'
      ? await ctx.existingFolder(given)
      : (await folderExists(ctx, environment, given))
        ? given
        : undefined;
  if (folder === undefined) throw new CommandError(`No such folder: ${given}`);
  const root = await ctx.git(environment).root(folder);
  if (root !== folder) {
    throw new CommandError(
      `Not the root of a git repository: ${folder}. Support sessions are cloned from it with git.`,
    );
  }
  const prepare = values.prepare?.trim();
  const saved = await save(ctx, (settings) => ({
    ...settings,
    supportTemplate: {
      path: folder,
      environment,
      ...(prepare !== undefined && prepare !== '' ? { prepare } : {}),
    },
  }));
  ctx.io.out(templateLine(saved));
}

export async function configCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [name, ...rest] = args;
  if (name === 'support-template') {
    await supportTemplate(rest, ctx);
    return;
  }
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [, value] = positionals;
  const settings = await loadSettings(ctx);
  if (name === undefined) {
    ctx.io.out(`language  ${settings.language}`);
    if (settings.supportTemplate !== undefined) ctx.io.out(templateLine(settings));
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
  await save(ctx, (stored) => ({ ...stored, language }));
  ctx.io.out(`language  ${language}`);
}
