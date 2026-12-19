import { screenSignature, type ScreenLayout, type WindowBounds } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { DetachedWindows, type WindowHandle } from './detached-windows.js';

const wide = { x: 0, y: 0, width: 2560, height: 1440 };
const laptop = { x: 2560, y: 400, width: 1920, height: 1080 };

interface FakeWindow extends WindowHandle {
  readonly key?: string;
  readonly pane?: string;
  current: WindowBounds;
  closed: boolean;
  focused: number;
  /** The user closes it. */
  userClose(): void;
  /** The user moves it. */
  userMove(bounds: WindowBounds): void;
}

function setup(
  stored: ScreenLayout[] = [],
  screens: WindowBounds[] = [wide],
  /** Pixels the system adds when a window is placed, as rounding does at some display scales. */
  rounding = 0,
  /** What a write waits for, as a slow disk would make it. */
  disk?: Promise<void>,
) {
  const opened: FakeWindow[] = [];
  let clock = 0;
  let displayList: WindowBounds[] | undefined;
  const pending: (() => void)[] = [];
  const written: ScreenLayout[][] = [];
  let changes = 0;
  let screenList = screens;
  const make = (
    bounds: WindowBounds,
    events?: { moved(): void; closed(): void },
    target?: { key: string; pane: string },
  ): FakeWindow => {
    const w: FakeWindow = {
      ...target,
      current: bounds,
      closed: false,
      focused: 0,
      bounds: () => w.current,
      setBounds: (b) => {
        w.current = { ...b, width: b.width + rounding, height: b.height + rounding };
      },
      focus: () => {
        w.focused += 1;
      },
      close: () => {
        if (w.closed) return;
        w.closed = true;
        events?.closed();
      },
      userClose: () => {
        w.close();
      },
      userMove: (b) => {
        w.current = b;
        events?.moved();
      },
    };
    return w;
  };
  const main = make({ x: 100, y: 100, width: 1280, height: 820 });
  const windows = new DetachedWindows({
    open: (target, bounds, events) => {
      const w = make(bounds ?? { x: 0, y: 0, width: 900, height: 600 }, events, target);
      opened.push(w);
      return w;
    },
    screens: () => screenList,
    displays: () => displayList ?? screenList,
    now: () => clock,
    later: (_ms, run) => {
      pending.push(run);
    },
    main: () => main,
    read: () => Promise.resolve(stored),
    write: (layouts) => {
      if (disk === undefined) {
        written.push(layouts);
        return undefined;
      }
      return disk.then(() => {
        written.push(layouts);
      });
    },
    changed: () => {
      changes += 1;
    },
  });
  return {
    windows,
    opened,
    main,
    last: () => written.at(-1) ?? [],
    changes: () => changes,
    setScreens: (s: WindowBounds[]) => {
      screenList = s;
    },
    /** The screens' whole areas, when they differ from the work areas. */
    setDisplays: (d: WindowBounds[]) => {
      displayList = d;
    },
    tick: (ms: number) => {
      clock += ms;
    },
    /** Runs what was put off, as its time comes. */
    runLater: () => {
      for (const run of pending.splice(0)) run();
    },
  };
}

const office = screenSignature([wide, laptop]);

describe('DetachedWindows', () => {
  it('opens a terminal in a window of its own once, and lists it for the main window', async () => {
    const t = setup();
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.windows.detach('i1', 'session');
    expect(t.opened).toHaveLength(1);
    expect(t.opened[0]?.focused).toBe(1);
    expect(t.windows.panes('i1')).toEqual(['session']);
    expect(t.windows.panes('i2')).toEqual([]);
    expect(t.last()[0]?.detached).toEqual([
      { instanceId: 'i1', pane: 'session', bounds: { x: 0, y: 0, width: 900, height: 600 } },
    ]);
    expect(t.changes()).toBe(1);
  });

  it('brings a terminal back when its window is closed, by the user or from the main window', async () => {
    const t = setup();
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.windows.detach('i1', 'shell-a');
    t.opened[0]?.userClose();
    expect(t.windows.panes('i1')).toEqual(['shell-a']);
    t.windows.bringBack('i1', 'shell-a');
    expect(t.opened[1]?.closed).toBe(true);
    expect(t.windows.panes('i1')).toEqual([]);
    expect(t.last()[0]?.detached).toEqual([]);
  });

  it('remembers where a window was moved, and where the main window is', async () => {
    const t = setup();
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.opened[0]?.userMove({ x: 50, y: 60, width: 700, height: 500 });
    t.main.current = { x: 5, y: 5, width: 1300, height: 900 };
    t.windows.moved();
    expect(t.last()[0]).toMatchObject({
      main: { x: 5, y: 5, width: 1300, height: 900 },
      detached: [{ bounds: { x: 50, y: 60, width: 700, height: 500 } }],
    });
  });

  it('opens again, at their place, the windows of the screens there are, for instances that still exist', async () => {
    const stored: ScreenLayout[] = [
      {
        screens: office,
        main: { x: 2600, y: 420, width: 1200, height: 800 },
        detached: [
          {
            instanceId: 'i1',
            pane: 'session',
            bounds: { x: 2700, y: 500, width: 900, height: 600 },
          },
          {
            instanceId: 'gone',
            pane: 'session',
            bounds: { x: 10, y: 10, width: 900, height: 600 },
          },
        ],
      },
    ];
    const t = setup(stored, [wide, laptop]);
    await t.windows.start((key) => key !== 'gone');
    expect(t.opened.map((w) => [w.key, w.pane, w.current.x])).toEqual([['i1', 'session', 2700]]);
    expect(t.main.current.x).toBe(2600);
  });

  it('keeps the places it restored when the system rounds them by a pixel or two', async () => {
    const main = { x: 2600, y: 420, width: 1200, height: 800 };
    const stored: ScreenLayout[] = [{ screens: office, main, detached: [] }];
    const t = setup(stored, [wide, laptop], 1);
    await t.windows.start(() => true);
    expect(t.main.current.width).toBe(1201);
    // The resize the placing itself caused, then a restart's worth of saves.
    t.windows.moved();
    void t.windows.leave();
    expect(t.last()[0]?.main).toEqual(main);
    // A real move is still kept.
    const t2 = setup(stored, [wide, laptop], 1);
    await t2.windows.start(() => true);
    t2.main.current = { x: 2650, y: 420, width: 1300, height: 800 };
    t2.windows.moved();
    expect(t2.last()[0]?.main).toEqual({ x: 2650, y: 420, width: 1300, height: 800 });
  });

  it('keeps the main window where it is when its place is on a screen that is gone', async () => {
    const stored: ScreenLayout[] = [
      {
        screens: screenSignature([wide]),
        main: { x: 3000, y: 500, width: 1200, height: 800 },
        detached: [],
      },
    ];
    const t = setup(stored, [wide]);
    await t.windows.start(() => true);
    expect(t.main.current.x).toBe(100);
  });

  it('when the screens change: keeps the old arrangement, puts back the new one, brings lost windows onto a screen', async () => {
    const t = setup([], [wide, laptop]);
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.opened[0]?.userMove({ x: 3000, y: 600, width: 900, height: 600 });
    // The laptop leaves its desk: only its own screen is left.
    t.setScreens([{ x: 0, y: 0, width: 1920, height: 1080 }]);
    t.windows.screensChanged();
    const away = t.opened[0]?.current;
    expect(away?.x).toBeGreaterThanOrEqual(0);
    expect((away?.x ?? 0) + (away?.width ?? 0)).toBeLessThanOrEqual(1920);
    t.opened[0]?.userMove({ x: 20, y: 20, width: 900, height: 600 });
    // Back on its desk: the office arrangement comes back.
    t.setScreens([wide, laptop]);
    t.windows.screensChanged();
    expect(t.opened[0]?.current.x).toBe(3000);
    expect(
      t
        .last()
        .map((l) => l.screens)
        .sort(),
    ).toEqual([office, screenSignature([{ x: 0, y: 0, width: 1920, height: 1080 }])].sort());
  });

  it('names a set of screens by their whole areas, not by where the taskbar leaves room', async () => {
    const stored: ScreenLayout[] = [
      { screens: office, main: { x: 2600, y: 420, width: 1200, height: 800 }, detached: [] },
    ];
    const t = setup(stored, [
      { ...wide, height: 1392 },
      { ...laptop, height: 1032 },
    ]);
    t.setDisplays([wide, laptop]);
    await t.windows.start(() => true);
    expect(t.main.current.x).toBe(2600);
    // The taskbar settles: the work areas change, the screens do not.
    t.setScreens([wide, laptop]);
    t.windows.screensChanged();
    t.tick(5000);
    t.windows.moved();
    expect(t.last().map((l) => l.screens)).toEqual([office]);
  });

  it('keeps no place the system gives windows while the screens settle', async () => {
    const t = setup([], [wide, laptop]);
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.opened[0]?.userMove({ x: 3000, y: 600, width: 900, height: 600 });
    const alone = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    t.setScreens(alone);
    t.windows.screensChanged();
    t.setScreens([wide, laptop]);
    t.windows.screensChanged();
    // The system resizes it as the screen comes back, then the user moves it.
    t.tick(500);
    t.opened[0]?.userMove({ x: 3000, y: 600, width: 1080, height: 600 });
    const at = (layouts: ScreenLayout[]) =>
      layouts.find((l) => l.screens === office)?.detached[0]?.bounds;
    expect(at(t.last())).toEqual({ x: 3000, y: 600, width: 900, height: 600 });
    t.tick(3000);
    t.opened[0]?.userMove({ x: 3100, y: 600, width: 900, height: 600 });
    expect(at(t.last())).toEqual({ x: 3100, y: 600, width: 900, height: 600 });
  });

  it('puts the windows back once the screens have settled, without keeping where the system put them', async () => {
    const t = setup([], [wide, laptop]);
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    t.opened[0]?.userMove({ x: 3000, y: 600, width: 900, height: 600 });
    t.setScreens([{ x: 0, y: 0, width: 1920, height: 1080 }]);
    t.windows.screensChanged();
    t.runLater();
    t.tick(5000);
    t.setScreens([wide, laptop]);
    t.windows.screensChanged();
    // Placed across screens of other scales, the window lands elsewhere at first.
    const w = t.opened[0];
    if (w === undefined) throw new Error('no window');
    w.current = { x: 2000, y: 400, width: 600, height: 400 };
    w.userMove(w.current);
    const at = () => t.last().find((l) => l.screens === office)?.detached[0]?.bounds;
    expect(at()).toEqual({ x: 3000, y: 600, width: 900, height: 600 });
    t.tick(3000);
    t.runLater();
    expect(w.current).toEqual({ x: 3000, y: 600, width: 900, height: 600 });
    expect(at()).toEqual({ x: 3000, y: 600, width: 900, height: 600 });
  });

  it('keeps the windows open at quit for the next start', async () => {
    const t = setup();
    await t.windows.start(() => true);
    t.windows.detach('i1', 'session');
    void t.windows.leave();
    t.opened[0]?.userClose();
    expect(t.last()[0]?.detached).toHaveLength(1);
  });

  it('tells when the last places are written, so that quitting can wait for them', async () => {
    let finish = (): void => undefined;
    const disk = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const t = setup([], [wide], 0, disk);
    await t.windows.start(() => true);
    t.main.current = { x: 300, y: 200, width: 1280, height: 820 };
    let left = false;
    const leaving = t.windows.leave().then(() => {
      left = true;
    });
    await Promise.resolve();
    expect(left).toBe(false);
    finish();
    await leaving;
    expect(t.last()[0]?.main).toEqual({ x: 300, y: 200, width: 1280, height: 820 });
  });
});
