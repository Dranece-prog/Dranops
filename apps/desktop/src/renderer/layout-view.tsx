// A tree of panes on screen: splits side by side or stacked, a handle between
// neighbours to resize them, and each pane a place to drop a terminal on one
// of its edges.

import { resizeSplit, type DropEdge, type LayoutNode } from '@dranops/core';
import { useState, type DragEvent, type PointerEvent, type ReactNode } from 'react';

import type { Translate } from '../shared/i18n.js';

/** What a dragged tab or instance carries: the pane to show. */
export const PANE_DRAG_TYPE = 'application/x-dranops-pane';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The edge of a pane nearest to a point, measured in shares of the pane. */
export function edgeAt(box: Box, x: number, y: number): DropEdge {
  const across = box.width > 0 ? (x - box.left) / box.width : 0.5;
  const down = box.height > 0 ? (y - box.top) / box.height : 0.5;
  const distances: [DropEdge, number][] = [
    ['left', across],
    ['right', 1 - across],
    ['top', down],
    ['bottom', 1 - down],
  ];
  distances.sort((a, b) => a[1] - b[1]);
  return distances[0]?.[0] ?? 'right';
}

interface Handlers {
  readonly t: Translate;
  readonly render: (pane: string) => ReactNode;
  /** A pane was dropped on an edge of `target`. */
  readonly onDrop: (target: string, pane: string, edge: DropEdge) => void;
  /** The handle between child `index` of the split at `path` and the next moved by `delta`. */
  readonly onResize: (path: number[], index: number, delta: number) => void;
}

function Pane({ id, handlers }: { readonly id: string; readonly handlers: Handlers }) {
  const [edge, setEdge] = useState<DropEdge | undefined>();
  const carries = (event: DragEvent) => event.dataTransfer.types.includes(PANE_DRAG_TYPE);
  const over = (event: DragEvent<HTMLDivElement>) => {
    if (!carries(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setEdge(edgeAt(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY));
  };
  return (
    <div
      className="layout-pane"
      data-pane={id}
      onDragOver={over}
      onDragEnter={over}
      onDragLeave={(event) => {
        // Leaving for a child of the pane is not leaving the pane.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEdge(undefined);
      }}
      onDrop={(event) => {
        const pane = event.dataTransfer.getData(PANE_DRAG_TYPE);
        setEdge(undefined);
        if (pane === '') return;
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        handlers.onDrop(id, pane, edgeAt(box, event.clientX, event.clientY));
      }}
    >
      {handlers.render(id)}
      {edge !== undefined && <div className={`drop-hint ${edge}`} aria-hidden="true" />}
    </div>
  );
}

function Split({
  node,
  path,
  handlers,
}: {
  readonly node: Extract<LayoutNode, { kind: 'split' }>;
  readonly path: number[];
  readonly handlers: Handlers;
}) {
  // While a handle is dragged: the sizes shown, before the move is sent.
  const [live, setLive] = useState<readonly number[] | undefined>();
  const sizes = live ?? node.sizes;
  const row = node.axis === 'row';
  const grab = (index: number) => (event: PointerEvent<HTMLDivElement>) => {
    const parent = event.currentTarget.parentElement;
    if (parent === null) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const whole = row ? parent.clientWidth : parent.clientHeight;
    const start = row ? event.clientX : event.clientY;
    let delta = 0;
    const move = (e: globalThis.PointerEvent) => {
      if (whole <= 0) return;
      delta = ((row ? e.clientX : e.clientY) - start) / whole;
      // The same rule as the stored move: what is shown is what is kept.
      const moved = resizeSplit(node, [], index, delta);
      setLive(moved.kind === 'split' ? moved.sizes : undefined);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setLive(undefined);
      if (delta !== 0) handlers.onResize(path, index, delta);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  return (
    <div className={`layout-split split-${node.axis}`}>
      {node.children.map((child, i) => (
        <SplitChild
          key={child.kind === 'pane' ? child.id : `split-${String(i)}`}
          child={child}
          share={sizes[i] ?? 0}
          path={[...path, i]}
          handlers={handlers}
          {...(i < node.children.length - 1
            ? {
                handle: (
                  <div
                    className="layout-handle"
                    role="separator"
                    aria-orientation={row ? 'vertical' : 'horizontal'}
                    aria-label={handlers.t('layout.resize')}
                    onPointerDown={grab(i)}
                  />
                ),
              }
            : {})}
        />
      ))}
    </div>
  );
}

function SplitChild({
  child,
  share,
  path,
  handlers,
  handle,
}: {
  readonly child: LayoutNode;
  readonly share: number;
  readonly path: number[];
  readonly handlers: Handlers;
  readonly handle?: ReactNode;
}) {
  return (
    <>
      <div className="layout-cell" style={{ flexGrow: share }}>
        <Node node={child} path={path} handlers={handlers} />
      </div>
      {handle}
    </>
  );
}

function Node({
  node,
  path,
  handlers,
}: {
  readonly node: LayoutNode;
  readonly path: number[];
  readonly handlers: Handlers;
}) {
  return node.kind === 'pane' ? (
    <Pane id={node.id} handlers={handlers} />
  ) : (
    <Split node={node} path={path} handlers={handlers} />
  );
}

export function LayoutView({
  node,
  t,
  render,
  onDrop,
  onResize,
}: {
  readonly node: LayoutNode;
  readonly t: Translate;
  readonly render: (pane: string) => ReactNode;
  readonly onDrop: (target: string, pane: string, edge: DropEdge) => void;
  readonly onResize: (path: number[], index: number, delta: number) => void;
}) {
  return <Node node={node} path={[]} handlers={{ t, render, onDrop, onResize }} />;
}
