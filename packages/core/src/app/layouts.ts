// How an instance's terminals are arranged: its session, its shells as tabs,
// the shell pinned beside the session, and for each shell the folder it was in
// and the end of its output. A user decision, stored and restored after a
// restart; pure functions over the stored record.

import type { Environment } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';

export interface ShellTab {
  readonly id: string;
  /** A launch terminal's name, shown on its tab instead of its folder. */
  readonly name?: string;
  /** For an SSH terminal: the server it connects to, connected again when it reopens. */
  readonly ssh?: string;
  /** The folder the shell was last seen in, as its own side writes it. */
  readonly cwd: string;
  readonly environment: Environment;
  /** The end of its output, shown again when it is reopened. */
  readonly tail?: string;
}

/** `session` names the session's tab; any other value a shell's id. */
export type TabId = string;

export interface TerminalLayout {
  readonly instanceId: string;
  readonly shells: readonly ShellTab[];
  readonly active: TabId;
  /** A shell shown beside the session rather than as a tab. */
  readonly pinned?: string;
  /** The app holds this instance's session: it is resumed after a restart. */
  readonly sessionOpen: boolean;
}

export const SESSION_TAB = 'session';
/** Characters of a shell's output kept to show again. */
export const TAIL_CHARS = 8000;

export function emptyLayout(instanceId: string): TerminalLayout {
  return { instanceId, shells: [], active: SESSION_TAB, sessionOpen: false };
}

export function layoutOf(layouts: readonly TerminalLayout[], instanceId: string): TerminalLayout {
  return layouts.find((l) => l.instanceId === instanceId) ?? emptyLayout(instanceId);
}

export function withLayout(
  layouts: readonly TerminalLayout[],
  layout: TerminalLayout,
): TerminalLayout[] {
  const at = layouts.findIndex((l) => l.instanceId === layout.instanceId);
  if (at < 0) return [...layouts, layout];
  return layouts.map((l, i) => (i === at ? layout : l));
}

export function addShell(layout: TerminalLayout, shell: ShellTab): TerminalLayout {
  return { ...layout, shells: [...layout.shells, shell], active: shell.id };
}

export function closeShell(layout: TerminalLayout, id: string): TerminalLayout {
  const at = layout.shells.findIndex((s) => s.id === id);
  if (at < 0) return layout;
  const shells = layout.shells.filter((s) => s.id !== id);
  const { pinned, ...rest } = layout;
  let active = layout.active;
  if (active === id) {
    const tabs = shells.filter((s) => s.id !== pinned);
    active = (tabs[at - 1] ?? tabs[at])?.id ?? SESSION_TAB;
  }
  return { ...rest, shells, active, ...(pinned !== undefined && pinned !== id ? { pinned } : {}) };
}

/** Pins a shell beside the session, or unpins with `undefined`. */
export function pinShell(layout: TerminalLayout, id: string | undefined): TerminalLayout {
  if (id === undefined) {
    const { instanceId, shells, active, sessionOpen } = layout;
    return { instanceId, shells, active, sessionOpen };
  }
  if (!layout.shells.some((s) => s.id === id)) return layout;
  return { ...layout, pinned: id, active: SESSION_TAB };
}

export function setActive(layout: TerminalLayout, tab: TabId): TerminalLayout {
  if (tab === layout.pinned) return { ...layout, active: SESSION_TAB };
  if (tab !== SESSION_TAB && !layout.shells.some((s) => s.id === tab)) return layout;
  return { ...layout, active: tab };
}

function changeShell(
  layout: TerminalLayout,
  id: string,
  change: (shell: ShellTab) => ShellTab,
): TerminalLayout {
  const at = layout.shells.findIndex((s) => s.id === id);
  const shell = layout.shells[at];
  if (shell === undefined) return layout;
  const next = change(shell);
  if (next === shell) return layout;
  return { ...layout, shells: layout.shells.map((s, i) => (i === at ? next : s)) };
}

export function shellMoved(layout: TerminalLayout, id: string, cwd: string): TerminalLayout {
  return changeShell(layout, id, (s) => (s.cwd === cwd ? s : { ...s, cwd }));
}

export function shellTail(layout: TerminalLayout, id: string, output: string): TerminalLayout {
  const tail = output.slice(-TAIL_CHARS);
  return changeShell(layout, id, (s) => (s.tail === tail ? s : { ...s, tail }));
}

export function sessionOpened(layout: TerminalLayout): TerminalLayout {
  return layout.sessionOpen ? layout : { ...layout, sessionOpen: true };
}

export function sessionClosed(layout: TerminalLayout): TerminalLayout {
  return layout.sessionOpen ? { ...layout, sessionOpen: false } : layout;
}

export interface RestorePlan {
  /** Instances whose session the app held when it stopped, and that no longer run. */
  readonly resume: readonly string[];
  /** Shells of active instances to open again, in their last folder. */
  readonly shells: readonly { readonly instanceId: string; readonly shell: ShellTab }[];
  /** The layouts kept: those of instances that still exist. */
  readonly layouts: readonly TerminalLayout[];
}

/**
 * What to bring back when the app starts. A session still running elsewhere
 * (the user's own terminal) is left alone: resuming it would run it twice.
 */
export function toRestore(
  instances: readonly Pick<Instance, 'id' | 'state' | 'sessionIds'>[],
  layouts: readonly TerminalLayout[],
  runningSessions: ReadonlySet<string>,
): RestorePlan {
  const byId = new Map(instances.map((i) => [i.id, i]));
  const kept = layouts.filter((l) => byId.has(l.instanceId));
  const resume: string[] = [];
  const shells: { instanceId: string; shell: ShellTab }[] = [];
  for (const layout of kept) {
    const instance = byId.get(layout.instanceId);
    if (instance?.state !== 'active') continue;
    const running = instance.sessionIds.some((id) => runningSessions.has(id));
    if (layout.sessionOpen && !running) resume.push(instance.id);
    for (const shell of layout.shells) shells.push({ instanceId: instance.id, shell });
  }
  return { resume, shells, layouts: kept };
}
