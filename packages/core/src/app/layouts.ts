// How an instance's terminals are arranged: its session and its shells as
// tabs, terminals placed beside the tabs in a tree (its own shells, other
// instances' sessions), and for each shell the folder it was in and the end of
// its output. A user decision, stored and restored after a
// restart; pure functions over the stored record.

import type { Environment } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import {
  dropPane,
  type DropEdge,
  type LayoutNode,
  paneIds,
  removePane,
  resizeSplit,
} from './layout-tree.js';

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
  /**
   * Terminals shown beside the tabs: a tree whose panes are `TABS_PANE`, shell
   * ids and `instancePane` ids. Absent when the tabs are alone.
   */
  readonly tree?: LayoutNode;
  /** The app holds this instance's session: it is resumed after a restart. */
  readonly sessionOpen: boolean;
}

export const SESSION_TAB = 'session';
/** The pane of the tree that shows the tabs. */
export const TABS_PANE = 'tabs';
const INSTANCE_PANE = 'instance:';

/** The pane that shows another instance's session. */
export function instancePane(instanceId: string): string {
  return `${INSTANCE_PANE}${instanceId}`;
}

/** The instance a pane shows the session of, if it is one. */
export function paneInstance(pane: string): string | undefined {
  return pane.startsWith(INSTANCE_PANE) ? pane.slice(INSTANCE_PANE.length) : undefined;
}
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

/** The tree of panes, the tabs alone when nothing is placed beside them. */
export function layoutTree(layout: TerminalLayout): LayoutNode {
  return layout.tree ?? { kind: 'pane', id: TABS_PANE };
}

/** The terminals placed beside the tabs, in reading order. */
export function placedPanes(layout: TerminalLayout): string[] {
  return paneIds(layout.tree).filter((p) => p !== TABS_PANE);
}

function withTree(layout: TerminalLayout, tree: LayoutNode | undefined): TerminalLayout {
  const { instanceId, shells, active, sessionOpen } = layout;
  const rest = { instanceId, shells, active, sessionOpen };
  if (tree === undefined || (tree.kind === 'pane' && tree.id === TABS_PANE)) return rest;
  return { ...rest, tree };
}

/** The tabs a click can show: the session and the shells not placed in the tree. */
function tabs(layout: TerminalLayout): ShellTab[] {
  const placed = new Set(placedPanes(layout));
  return layout.shells.filter((s) => !placed.has(s.id));
}

export function closeShell(layout: TerminalLayout, id: string): TerminalLayout {
  const at = layout.shells.findIndex((s) => s.id === id);
  if (at < 0) return layout;
  const tree = layout.tree !== undefined ? removePane(layout.tree, id) : undefined;
  const next = withTree({ ...layout, shells: layout.shells.filter((s) => s.id !== id) }, tree);
  let active = layout.active;
  if (active === id) {
    const open = tabs(next);
    const before = layout.shells.slice(0, at).filter((s) => open.includes(s));
    active = (before.at(-1) ?? open[0])?.id ?? SESSION_TAB;
  }
  return { ...next, active };
}

/**
 * Shows a terminal on the `edge` of the pane `target`: one of the instance's
 * shells, or another instance's session (`instancePane`). One already placed
 * moves; a shown tab gives way to the session.
 */
export function placeTerminal(
  layout: TerminalLayout,
  pane: string,
  target: string,
  edge: DropEdge,
): TerminalLayout {
  const other = paneInstance(pane);
  const known =
    other !== undefined
      ? other !== '' && other !== layout.instanceId
      : layout.shells.some((s) => s.id === pane);
  if (!known) return layout;
  const tree = layoutTree(layout);
  if (!paneIds(tree).includes(target)) return layout;
  const next = withTree(layout, dropPane(tree, target, pane, edge));
  return next.active === pane ? { ...next, active: SESSION_TAB } : next;
}

/** Puts a placed terminal back: a shell among the tabs, another instance out of view. */
export function unplaceTerminal(layout: TerminalLayout, pane: string): TerminalLayout {
  if (pane === TABS_PANE || layout.tree === undefined) return layout;
  if (!paneIds(layout.tree).includes(pane)) return layout;
  return withTree(layout, removePane(layout.tree, pane));
}

/** Moves a handle of the tree; see `resizeSplit`. */
export function resizeLayout(
  layout: TerminalLayout,
  path: readonly number[],
  index: number,
  delta: number,
): TerminalLayout {
  if (layout.tree === undefined) return layout;
  const tree = resizeSplit(layout.tree, path, index, delta);
  return tree === layout.tree ? layout : { ...layout, tree };
}

export function setActive(layout: TerminalLayout, tab: TabId): TerminalLayout {
  if (placedPanes(layout).includes(tab)) return { ...layout, active: SESSION_TAB };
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
  // A pane of an instance that is gone is taken out.
  const kept = layouts
    .filter((l) => byId.has(l.instanceId))
    .map((l) =>
      placedPanes(l).reduce((layout, pane) => {
        const other = paneInstance(pane);
        return other !== undefined && !byId.has(other) ? unplaceTerminal(layout, pane) : layout;
      }, l),
    );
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
