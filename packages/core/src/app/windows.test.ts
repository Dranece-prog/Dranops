import { describe, expect, it } from 'vitest';

import { decodeCollection, encodeCollection } from '../store/collection.js';
import { windowsSpec } from '../store/collections.js';
import {
  detach,
  layoutForScreens,
  onScreen,
  reattach,
  rememberLayout,
  screenSignature,
  type ScreenLayout,
} from './windows.js';

const wide = { x: 0, y: 0, width: 2560, height: 1440 };
const laptop = { x: 2560, y: 400, width: 1920, height: 1080 };

describe('screenSignature', () => {
  it('names a set of screens whatever the order they are listed in', () => {
    expect(screenSignature([wide, laptop])).toBe(screenSignature([laptop, wide]));
    expect(screenSignature([wide])).not.toBe(screenSignature([wide, laptop]));
    expect(screenSignature([wide])).toBe('0,0,2560x1440');
  });
});

describe('onScreen', () => {
  it('keeps a window that shows enough of itself on one of the screens', () => {
    expect(onScreen({ x: 100, y: 100, width: 800, height: 600 }, [wide])).toBe(true);
    // Mostly off the right edge, but its title bar is still there.
    expect(onScreen({ x: 2400, y: 100, width: 800, height: 600 }, [wide])).toBe(true);
  });

  it('drops one left on a screen that is gone', () => {
    expect(onScreen({ x: 3000, y: 500, width: 800, height: 600 }, [wide])).toBe(false);
    expect(onScreen({ x: 3000, y: 500, width: 800, height: 600 }, [wide, laptop])).toBe(true);
  });
});

describe('the windows of a screen configuration', () => {
  const office: ScreenLayout = {
    screens: screenSignature([wide, laptop]),
    main: { x: 0, y: 0, width: 1600, height: 1000 },
    detached: [],
  };

  it('remembers one layout per set of screens, and finds it again', () => {
    const home: ScreenLayout = { screens: screenSignature([laptop]), detached: [] };
    let all = rememberLayout([], office);
    all = rememberLayout(all, home);
    expect(layoutForScreens(all, office.screens)).toEqual(office);
    const moved = { ...office, main: { x: 10, y: 10, width: 1600, height: 1000 } };
    all = rememberLayout(all, moved);
    expect(all).toHaveLength(2);
    expect(layoutForScreens(all, office.screens)).toEqual(moved);
    expect(layoutForScreens(all, 'other')).toBeUndefined();
  });

  it('detaches a terminal once, with its place, and brings it back', () => {
    const bounds = { x: 2600, y: 450, width: 900, height: 600 };
    let layout = detach(office, { instanceId: 'i1', pane: 'session', bounds });
    layout = detach(layout, { instanceId: 'i1', pane: 'session', bounds: { ...bounds, x: 2700 } });
    expect(layout.detached).toEqual([
      { instanceId: 'i1', pane: 'session', bounds: { ...bounds, x: 2700 } },
    ]);
    layout = detach(layout, { instanceId: 'i1', pane: 'shell-a', bounds });
    expect(reattach(layout, 'i1', 'session').detached.map((d) => d.pane)).toEqual(['shell-a']);
    expect(reattach(layout, 'i9', 'session')).toBe(layout);
  });

  it('is stored and read back', () => {
    const layout = detach(office, {
      instanceId: 'i1',
      pane: 'session',
      bounds: { x: 2600, y: 450, width: 900, height: 600 },
    });
    const text = encodeCollection(windowsSpec, [layout]);
    expect(decodeCollection(windowsSpec, text)).toEqual({ ok: true, value: [layout] });
    expect(
      decodeCollection(
        windowsSpec,
        '{"version":1,"items":[{"screens":"x","detached":[{"instanceId":"i1","pane":"session","bounds":{"x":0}}]}]}',
      ).ok,
    ).toBe(false);
  });
});
