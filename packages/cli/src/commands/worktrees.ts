import { parseArgs } from 'node:util';

import { instancesSpec, projectsSpec } from '@dranops/core';

import { loadOrFail, UsageError, type Context } from '../context.js';
import { table } from '../format.js';
import { folderExists, short } from './instances.js';
import { formatAge } from './sessions.js';

export const WORKTREE_USAGE = ['dranops worktree list'];

/** 512 B, 3.4 KB, 12.0 MB, 1.2 GB. */
export function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return '?';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${units[unit] ?? ''}`;
}

/** The worktrees instances hold now: those removed on archive are not listed. */
async function listWorktrees(ctx: Context): Promise<string[]> {
  const instances = await loadOrFail(ctx.store, instancesSpec);
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const now = ctx.now();
  const rows: string[][] = [];
  for (const instance of instances) {
    for (const folder of instance.folders ?? []) {
      const project = projects.find((p) => p.id === folder.projectId);
      if (!folder.worktree || !project) continue;
      if (!(await folderExists(ctx, project.environment, folder.path))) continue;
      rows.push([
        short(instance.id),
        instance.ticket?.id ?? '',
        project.key,
        folder.branch ?? '(none)',
        instance.state,
        formatAge(instance.createdAt, now),
        formatSize(await ctx.folderSize(project.environment, folder.path)),
        folder.path,
      ]);
    }
  }
  if (rows.length === 0) return ['No worktrees.'];
  return table(['INSTANCE', 'TICKET', 'PROJECT', 'BRANCH', 'STATE', 'AGE', 'SIZE', 'PATH'], rows);
}

export async function worktreeCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [sub] = positionals;
  if (sub !== 'list') {
    throw new UsageError(sub === undefined ? 'worktree needs a subcommand' : `Unknown: ${sub}`);
  }
  for (const line of await listWorktrees(ctx)) ctx.io.out(line);
}
