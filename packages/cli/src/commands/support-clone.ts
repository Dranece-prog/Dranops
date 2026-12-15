// The clone a support session works in: made from the support template when
// the session starts, prepared in its terminal before the agent, removed when
// the instance is archived or forgotten, and made again when it resumes.

import {
  cloneRefusal,
  formatEnvironment,
  supportClonePlace,
  type Environment,
  type Instance,
  type SupportTemplate,
} from '@dranops/core';

import { CommandError, ForceNeeded, unwrap, type Context } from '../context.js';
import { loadSettings } from './config.js';

/** Where a new support session works: its clone, or nothing when no template is set. */
export async function newSupportClone(
  ctx: Context,
  instanceId: string,
): Promise<{ readonly path: string; readonly environment: Environment } | undefined> {
  const template = (await loadSettings(ctx)).supportTemplate;
  if (template === undefined) return undefined;
  const path = await clonePlace(ctx, template.environment, instanceId);
  await makeClone(ctx, template, path);
  return { path, environment: template.environment };
}

async function clonePlace(
  ctx: Context,
  environment: Environment,
  instanceId: string,
): Promise<string> {
  const root = await ctx.worktreeRoot(environment);
  if (root === undefined) {
    throw new CommandError('Could not find where to put the clone of the support template.');
  }
  return supportClonePlace(root, instanceId);
}

/** Clones the template and runs its preparation; a failed preparation removes the clone. */
async function makeClone(ctx: Context, template: SupportTemplate, path: string): Promise<void> {
  const git = ctx.git(template.environment);
  ctx.io.out(`Cloning the support template ${template.path} into ${path}.`);
  unwrap(await git.clone(template.path, path));
  if (template.prepare === undefined) return;
  ctx.io.out(`Preparing the clone: ${template.prepare}`);
  const code = await ctx.runVisible(template.environment, path, template.prepare);
  if (code === 0) return;
  await git.removeClone(path);
  throw new CommandError(
    `The preparation command ended with code ${String(code)}: the agent does not start, and the clone is removed.`,
  );
}

/** Removes a support session's clone; one holding work stops it, unless forced. */
export async function removeSupportClone(
  ctx: Context,
  instance: Instance,
  force: boolean,
): Promise<void> {
  const path = instance.supportClone;
  if (path === undefined) return;
  const git = ctx.git(instance.environment);
  const changes = await git.worktreeChanges(path);
  // Already gone: nothing to lose, nothing to remove.
  if (changes === undefined) return;
  const commits = (await git.unpushedCommits(path)) ?? [];
  const refusal = cloneRefusal(path, changes, commits);
  if (refusal !== undefined && !force) throw new ForceNeeded(refusal);
  unwrap(await git.removeClone(path));
  ctx.io.out(`Removed the support clone ${path}.`);
}

/** Makes a support session's clone again, from the template set now, when it is gone. */
export async function restoreSupportClone(ctx: Context, instance: Instance): Promise<void> {
  const path = instance.supportClone;
  if (path === undefined) return;
  if ((await ctx.git(instance.environment).worktreeChanges(path)) !== undefined) return;
  const template = (await loadSettings(ctx)).supportTemplate;
  if (template === undefined) {
    throw new CommandError(
      `The support clone ${path} is gone and no support template is set to clone it again: set one with dranops config support-template.`,
    );
  }
  // The clone's path belongs to the instance's side: another distribution is another side.
  const from = formatEnvironment(template.environment);
  const here = formatEnvironment(instance.environment);
  if (from !== here) {
    throw new CommandError(
      `The support clone ${path} is gone, and the support template is now on another side (${from}): it cannot be made again in ${here}.`,
    );
  }
  await makeClone(ctx, template, path);
}
