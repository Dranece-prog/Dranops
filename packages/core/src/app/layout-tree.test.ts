import { describe, expect, it } from 'vitest';

import {
  type LayoutNode,
  dropPane,
  MIN_SHARE,
  paneIds,
  parseLayoutTree,
  removePane,
  resizeSplit,
} from './layout-tree.js';

const pane = (id: string): LayoutNode => ({ kind: 'pane', id });

/** The shape alone, to read a tree at a glance: `a`, `row(a,b)`, `column(a,row(b,c))`. */
function shape(node: LayoutNode | undefined): string {
  if (node === undefined) return '-';
  if (node.kind === 'pane') return node.id;
  return `${node.axis}(${node.children.map(shape).join(',')})`;
}

function sizes(node: LayoutNode | undefined): readonly number[] {
  return node?.kind === 'split' ? node.sizes.map((s) => Math.round(s * 1000) / 1000) : [];
}

describe('dropPane', () => {
  it('splits a single pane on the side it is dropped on', () => {
    expect(shape(dropPane(pane('a'), 'a', 'b', 'right'))).toBe('row(a,b)');
    expect(shape(dropPane(pane('a'), 'a', 'b', 'left'))).toBe('row(b,a)');
    expect(shape(dropPane(pane('a'), 'a', 'b', 'top'))).toBe('column(b,a)');
    expect(shape(dropPane(pane('a'), 'a', 'b', 'bottom'))).toBe('column(a,b)');
  });

  it('extends a split on the same axis instead of nesting, giving half of the target share', () => {
    const two = dropPane(pane('a'), 'a', 'b', 'right');
    const three = dropPane(two, 'b', 'c', 'right');
    expect(shape(three)).toBe('row(a,b,c)');
    expect(sizes(three)).toEqual([0.5, 0.25, 0.25]);
  });

  it('nests a split on the other axis', () => {
    const two = dropPane(pane('a'), 'a', 'b', 'right');
    expect(shape(dropPane(two, 'b', 'c', 'bottom'))).toBe('row(a,column(b,c))');
  });

  it('moves a pane already in the tree instead of showing it twice', () => {
    const three = dropPane(dropPane(pane('a'), 'a', 'b', 'right'), 'b', 'c', 'right');
    expect(shape(dropPane(three, 'a', 'c', 'top'))).toBe('row(column(c,a),b)');
  });

  it('leaves the tree as it is when the target is missing or is the pane itself', () => {
    const two = dropPane(pane('a'), 'a', 'b', 'right');
    expect(dropPane(two, 'x', 'c', 'right')).toBe(two);
    expect(dropPane(two, 'a', 'a', 'right')).toBe(two);
  });
});

describe('removePane', () => {
  it('collapses a split left with one child into that child', () => {
    const two = dropPane(pane('a'), 'a', 'b', 'right');
    expect(shape(removePane(two, 'b'))).toBe('a');
  });

  it('flattens a collapsed split into a parent on the same axis', () => {
    // row(a, column(b, row(c, d))) without b: row(c, d) joins the outer row.
    let tree = dropPane(pane('a'), 'a', 'b', 'right');
    tree = dropPane(tree, 'b', 'c', 'bottom');
    tree = dropPane(tree, 'c', 'd', 'right');
    expect(shape(tree)).toBe('row(a,column(b,row(c,d)))');
    const after = removePane(tree, 'b');
    expect(shape(after)).toBe('row(a,c,d)');
    expect(sizes(after)).toEqual([0.5, 0.25, 0.25]);
  });

  it('shares the freed space among the others, in proportion', () => {
    const three = dropPane(dropPane(pane('a'), 'a', 'b', 'right'), 'b', 'c', 'right');
    expect(sizes(removePane(three, 'a'))).toEqual([0.5, 0.5]);
  });

  it('leaves nothing when the last pane goes, and the tree as it is for a missing one', () => {
    expect(removePane(pane('a'), 'a')).toBeUndefined();
    const two = dropPane(pane('a'), 'a', 'b', 'right');
    expect(removePane(two, 'x')).toBe(two);
  });
});

describe('resizeSplit', () => {
  const three = dropPane(dropPane(pane('a'), 'a', 'b', 'right'), 'b', 'c', 'right');

  it('moves the handle between two children, the others unchanged', () => {
    expect(sizes(resizeSplit(three, [], 0, 0.1))).toEqual([0.6, 0.15, 0.25]);
    expect(sizes(resizeSplit(three, [], 1, -0.05))).toEqual([0.5, 0.2, 0.3]);
  });

  it('keeps every child at the smallest share', () => {
    expect(MIN_SHARE).toBe(0.1);
    expect(sizes(resizeSplit(three, [], 0, 0.5))).toEqual([0.65, 0.1, 0.25]);
  });

  it('reaches a nested split by its path, and ignores a path that leads nowhere', () => {
    const nested = dropPane(three, 'b', 'd', 'bottom');
    const resized = resizeSplit(nested, [1], 0, 0.2);
    expect(sizes(resized.kind === 'split' ? resized.children[1] : undefined)).toEqual([0.7, 0.3]);
    expect(resizeSplit(nested, [0], 0, 0.2)).toBe(nested);
    expect(resizeSplit(nested, [], 5, 0.2)).toBe(nested);
  });
});

describe('paneIds', () => {
  it('lists the panes left to right, top to bottom', () => {
    const tree = dropPane(dropPane(pane('a'), 'a', 'b', 'right'), 'a', 'c', 'bottom');
    expect(paneIds(tree)).toEqual(['a', 'c', 'b']);
  });
});

describe('parseLayoutTree', () => {
  it('reads back a stored tree', () => {
    const tree = dropPane(dropPane(pane('a'), 'a', 'b', 'right'), 'a', 'c', 'bottom');
    expect(parseLayoutTree(JSON.parse(JSON.stringify(tree)))).toEqual(tree);
  });

  it('refuses a malformed one: a split of one child, sizes that do not match, a pane twice', () => {
    expect(parseLayoutTree({ kind: 'pane' })).toBeUndefined();
    expect(
      parseLayoutTree({ kind: 'split', axis: 'row', children: [pane('a')], sizes: [1] }),
    ).toBeUndefined();
    expect(
      parseLayoutTree({ kind: 'split', axis: 'row', children: [pane('a'), pane('b')], sizes: [1] }),
    ).toBeUndefined();
    expect(
      parseLayoutTree({
        kind: 'split',
        axis: 'diagonal',
        children: [pane('a'), pane('b')],
        sizes: [0.5, 0.5],
      }),
    ).toBeUndefined();
    expect(
      parseLayoutTree({
        kind: 'split',
        axis: 'row',
        children: [pane('a'), pane('a')],
        sizes: [0.5, 0.5],
      }),
    ).toBeUndefined();
  });

  it('brings sizes that do not add up back to a whole', () => {
    const read = parseLayoutTree({
      kind: 'split',
      axis: 'row',
      children: [pane('a'), pane('b')],
      sizes: [2, 6],
    });
    expect(sizes(read)).toEqual([0.25, 0.75]);
  });
});
