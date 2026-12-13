// What the window derives from the workspace view, kept out of React to test.

import type { WorkspaceView } from '../shared/contract.js';

/** Every terminal the view names, and whether its program runs. */
export function terminalsOf(view: WorkspaceView | undefined): Map<string, boolean> {
  const all = new Map<string, boolean>();
  if (!view) return all;
  for (const instance of Object.values(view.instances)) {
    if (instance.session) all.set(instance.session.terminalId, instance.session.running);
    for (const shell of instance.shells) all.set(shell.terminalId, shell.running);
  }
  for (const launch of view.launches) all.set(launch.terminalId, launch.running);
  return all;
}

/**
 * Terminals whose screen must be dropped: gone from the view, or started again
 * under the same id (a resumed session), whose output starts over.
 */
export function staleTerminals(before: WorkspaceView | undefined, after: WorkspaceView): string[] {
  const was = terminalsOf(before);
  const now = terminalsOf(after);
  const stale: string[] = [];
  for (const [id, running] of was) {
    const next = now.get(id);
    if (next === undefined || (!running && next)) stale.push(id);
  }
  return stale;
}

/** A shell's tab label: the last part of its folder. */
export function folderName(cwd: string): string {
  const parts = cwd.split(/[\\/]+/).filter((part) => part !== '');
  return parts.at(-1) ?? cwd;
}
