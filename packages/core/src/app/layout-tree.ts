// A free arrangement of panes: a tree of splits whose leaves are panes, each
// named by an id the caller gives meaning to. Pure functions; every change
// returns a new tree, or the same one when nothing changes.

/** `row`: children side by side; `column`: one above the other. */
export type SplitAxis = 'row' | 'column';

export const DROP_EDGES = ['left', 'right', 'top', 'bottom'] as const;
/** Where a pane is dropped on another one. */
export type DropEdge = (typeof DROP_EDGES)[number];

export type LayoutNode =
  | { readonly kind: 'pane'; readonly id: string }
  | {
      readonly kind: 'split';
      readonly axis: SplitAxis;
      /** Two children or more. */
      readonly children: readonly LayoutNode[];
      /** Each child's share of the split, adding up to 1. */
      readonly sizes: readonly number[];
    };

/** The smallest share a resize leaves to a child. */
export const MIN_SHARE = 0.1;

/**
 * A split built well: a child split on the same axis is merged into it, a
 * split of one child is that child, and the sizes add up to 1.
 */
function split(
  axis: SplitAxis,
  children: readonly LayoutNode[],
  sizes: readonly number[],
): LayoutNode | undefined {
  const flat: LayoutNode[] = [];
  const shares: number[] = [];
  children.forEach((child, i) => {
    const share = sizes[i] ?? 0;
    if (child.kind === 'split' && child.axis === axis) {
      child.children.forEach((grandchild, j) => {
        flat.push(grandchild);
        shares.push(share * (child.sizes[j] ?? 0));
      });
    } else {
      flat.push(child);
      shares.push(share);
    }
  });
  const [only] = flat;
  if (only === undefined) return undefined;
  if (flat.length === 1) return only;
  const total = shares.reduce((a, b) => a + b, 0);
  const even = 1 / flat.length;
  return {
    kind: 'split',
    axis,
    children: flat,
    sizes: total > 0 ? shares.map((s) => s / total) : flat.map(() => even),
  };
}

function contains(node: LayoutNode, id: string): boolean {
  return node.kind === 'pane' ? node.id === id : node.children.some((c) => contains(c, id));
}

/** The panes, left to right and top to bottom. */
export function paneIds(node: LayoutNode | undefined): string[] {
  if (node === undefined) return [];
  return node.kind === 'pane' ? [node.id] : node.children.flatMap(paneIds);
}

/** Takes a pane out; the space it held goes to the others. Undefined when none is left. */
export function removePane(tree: LayoutNode, id: string): LayoutNode | undefined {
  if (!contains(tree, id)) return tree;
  const without = (node: LayoutNode): LayoutNode | undefined => {
    if (node.kind === 'pane') return node.id === id ? undefined : node;
    const kept: LayoutNode[] = [];
    const sizes: number[] = [];
    node.children.forEach((child, i) => {
      const next = without(child);
      if (next !== undefined) {
        kept.push(next);
        sizes.push(node.sizes[i] ?? 0);
      }
    });
    return split(node.axis, kept, sizes);
  };
  return without(tree);
}

/**
 * Shows pane `id` on the `edge` of pane `target`. A pane already in the tree
 * moves. On the axis of the split the target is in, the split is extended
 * rather than nested; the new pane takes half of the target's share.
 */
export function dropPane(tree: LayoutNode, target: string, id: string, edge: DropEdge): LayoutNode {
  if (target === id || !contains(tree, target)) return tree;
  const base = removePane(tree, id);
  if (base === undefined) return tree;
  const axis: SplitAxis = edge === 'left' || edge === 'right' ? 'row' : 'column';
  const before = edge === 'left' || edge === 'top';
  const added: LayoutNode = { kind: 'pane', id };
  const place = (node: LayoutNode): LayoutNode => {
    if (node.kind === 'pane') {
      if (node.id !== target) return node;
      return split(axis, before ? [added, node] : [node, added], [0.5, 0.5]) ?? node;
    }
    const at = node.children.findIndex((c) => c.kind === 'pane' && c.id === target);
    if (at >= 0 && node.axis === axis) {
      const share = (node.sizes[at] ?? 0) / 2;
      const children = [...node.children];
      const sizes = [...node.sizes];
      children.splice(before ? at : at + 1, 0, added);
      sizes.splice(at, 1, share, share);
      return split(axis, children, sizes) ?? node;
    }
    return split(node.axis, node.children.map(place), node.sizes) ?? node;
  };
  return place(base);
}

/**
 * Moves the handle between child `index` and the next one of the split at
 * `path` (child indexes from the root) by `delta` of that split; each keeps
 * at least `MIN_SHARE`.
 */
export function resizeSplit(
  tree: LayoutNode,
  path: readonly number[],
  index: number,
  delta: number,
): LayoutNode {
  if (tree.kind !== 'split') return tree;
  const [step, ...rest] = path;
  if (step !== undefined) {
    const child = tree.children[step];
    if (child === undefined) return tree;
    const next = resizeSplit(child, rest, index, delta);
    if (next === child) return tree;
    return { ...tree, children: tree.children.map((c, i) => (i === step ? next : c)) };
  }
  const first = tree.sizes[index];
  const second = tree.sizes[index + 1];
  if (first === undefined || second === undefined) return tree;
  const pair = first + second;
  if (pair < 2 * MIN_SHARE) return tree;
  const moved = Math.min(Math.max(first + delta, MIN_SHARE), pair - MIN_SHARE);
  if (moved === first) return tree;
  const sizes = [...tree.sizes];
  sizes[index] = moved;
  sizes[index + 1] = pair - moved;
  return { ...tree, sizes };
}

/** A stored tree read back, or undefined when it is not one; sizes are brought back to a whole. */
export function parseLayoutTree(value: unknown): LayoutNode | undefined {
  const seen = new Set<string>();
  const read = (v: unknown): LayoutNode | undefined => {
    if (typeof v !== 'object' || v === null) return undefined;
    const node = v as Record<string, unknown>;
    if (node.kind === 'pane') {
      if (typeof node.id !== 'string' || node.id === '' || seen.has(node.id)) return undefined;
      seen.add(node.id);
      return { kind: 'pane', id: node.id };
    }
    if (node.kind !== 'split') return undefined;
    if (node.axis !== 'row' && node.axis !== 'column') return undefined;
    const { children, sizes } = node;
    if (!Array.isArray(children) || !Array.isArray(sizes)) return undefined;
    if (children.length < 2 || sizes.length !== children.length) return undefined;
    const shares: number[] = [];
    for (const s of sizes) {
      if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) return undefined;
      shares.push(s);
    }
    const parsed: LayoutNode[] = [];
    for (const c of children) {
      const child = read(c);
      if (child === undefined) return undefined;
      parsed.push(child);
    }
    return split(node.axis, parsed, shares);
  };
  return read(value);
}
