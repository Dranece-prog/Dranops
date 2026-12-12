import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';

/** Whether an instance works in the project folder itself (not in a worktree of it). */
function inProjectFolder(instance: Instance, projectId: string): boolean {
  // Before v3 an instance always worked in its projects' own folders.
  if (instance.folders === undefined) return instance.projectIds.includes(projectId);
  return instance.folders.some((f) => f.projectId === projectId && !f.worktree);
}

/**
 * The instance already working in the project folder, if any: an active or a
 * sleeping one (a sleeping instance keeps its branch checked out there). Another
 * instance on the project then gets a worktree.
 */
export function mainFolderHolder(
  project: Project,
  instances: readonly Instance[],
  exceptId?: string,
): Instance | undefined {
  return instances.find(
    (i) => i.id !== exceptId && i.state !== 'archived' && inProjectFolder(i, project.id),
  );
}

/** Where an instance's worktree goes under the worktree root: short, for Windows paths. */
export function worktreeSegments(projectKey: string, instanceId: string): [string, string] {
  return [projectKey, instanceId.slice(0, 8)];
}

const SHOWN_CHANGES = 10;

/**
 * Why worktrees cannot be removed: the uncommitted changes they hold, as
 * `git status --porcelain` lines. Undefined when they are all clean.
 */
export function worktreeRefusal(
  worktrees: readonly { readonly path: string; readonly changes: readonly string[] }[],
): string | undefined {
  const dirty = worktrees.filter((w) => w.changes.length > 0);
  if (dirty.length === 0) return undefined;
  const lines = ['Uncommitted changes would be lost:'];
  for (const { path, changes } of dirty) {
    lines.push(path, ...changes.slice(0, SHOWN_CHANGES).map((c) => `  ${c}`));
    if (changes.length > SHOWN_CHANGES) {
      lines.push(`  … and ${String(changes.length - SHOWN_CHANGES)} more`);
    }
  }
  lines.push('Commit or stash them in the worktree, or use --force to remove it anyway.');
  return lines.join('\n');
}
