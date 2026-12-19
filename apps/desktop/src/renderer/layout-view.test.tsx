import type { LayoutNode } from '@dranops/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { translator } from '../shared/i18n.js';
import { edgeAt, LayoutView } from './layout-view.js';

const t = translator('en');
const box = { left: 0, top: 0, width: 400, height: 200 };

describe('edgeAt', () => {
  it('names the nearest edge, in proportion to the size of the pane', () => {
    expect(edgeAt(box, 10, 100)).toBe('left');
    expect(edgeAt(box, 390, 100)).toBe('right');
    expect(edgeAt(box, 200, 5)).toBe('top');
    expect(edgeAt(box, 200, 195)).toBe('bottom');
    // Measured in shares of the pane, not in pixels.
    expect(edgeAt(box, 100, 49)).toBe('top');
    expect(edgeAt(box, 99, 100)).toBe('left');
  });
});

describe('LayoutView', () => {
  const tree: LayoutNode = {
    kind: 'split',
    axis: 'row',
    children: [
      { kind: 'pane', id: 'tabs' },
      {
        kind: 'split',
        axis: 'column',
        children: [
          { kind: 'pane', id: 'a' },
          { kind: 'pane', id: 'b' },
        ],
        sizes: [0.5, 0.5],
      },
    ],
    sizes: [0.6, 0.4],
  };

  it('draws each pane with its share and a handle between neighbours', () => {
    const markup = renderToStaticMarkup(
      <LayoutView
        node={tree}
        t={t}
        render={(id) => <span>pane {id}</span>}
        onDrop={() => undefined}
        onResize={() => undefined}
      />,
    );
    expect(markup).toContain('class="layout-split split-row"');
    expect(markup).toContain('class="layout-split split-column"');
    expect(markup).toContain('flex-grow:0.6');
    expect(markup).toContain('flex-grow:0.4');
    expect(markup.match(/role="separator"/g)).toHaveLength(2);
    expect(markup).toContain('aria-orientation="vertical"');
    expect(markup).toContain('aria-orientation="horizontal"');
    expect(markup).toContain('data-pane="b"');
    expect(markup).toContain('pane tabs');
  });

  it('draws a lone pane without a split', () => {
    const markup = renderToStaticMarkup(
      <LayoutView
        node={{ kind: 'pane', id: 'tabs' }}
        t={t}
        render={(id) => <span>pane {id}</span>}
        onDrop={() => undefined}
        onResize={() => undefined}
      />,
    );
    expect(markup).not.toContain('layout-split');
    expect(markup).not.toContain('separator');
  });
});
