// Terminals in windows of their own, and where every window of the app was on
// each set of screens. Everything it touches is given, so it is tested
// without Electron.

import {
  detach,
  layoutForScreens,
  onScreen,
  rememberLayout,
  screenSignature,
  type ScreenLayout,
  type WindowBounds,
} from '@dranops/core';

export interface WindowHandle {
  bounds(): WindowBounds;
  setBounds(bounds: WindowBounds): void;
  focus(): void;
  /** Closes it; its `closed` event follows. */
  close(): void;
}

export interface WindowEvents {
  /** Moved or resized by the user. */
  moved(): void;
  closed(): void;
}

export interface DetachedDeps {
  /** A window showing one terminal of an instance; at the place given, or where the system puts it. */
  open(
    target: { readonly key: string; readonly pane: string },
    bounds: WindowBounds | undefined,
    events: WindowEvents,
  ): WindowHandle;
  /** The work area of each screen. */
  screens(): WindowBounds[];
  /**
   * Each screen's whole area, which names a set of screens: work areas move
   * with the taskbar, several times while a screen comes back. Absent: the
   * work areas.
   */
  displays?(): WindowBounds[];
  /** Milliseconds now; absent: the system clock. */
  now?(): number;
  /** Runs something later; absent: a timer. */
  later?(ms: number, run: () => void): void;
  main(): WindowHandle | undefined;
  read(): Promise<ScreenLayout[]>;
  /** Keeps the layouts; what it returns ends once they are kept. */
  write(layouts: ScreenLayout[]): Promise<void> | undefined;
  /** The set of detached terminals changed: the main window shows it. */
  changed(): void;
}

interface Open {
  readonly key: string;
  readonly pane: string;
  readonly handle: WindowHandle;
}

const id = (key: string, pane: string) => `${key}\n${pane}`;
const MAIN = 'main';

/**
 * Pixels by which the system may change a place it was given: at some display
 * scales a window put at a size reads back one pixel larger. Within them, the
 * place given is what is kept, or it would grow at every start.
 */
const ROUNDING = 2;

/**
 * How long after a change of screens the system may still move and resize
 * windows on its own: what it does then is not kept as the user's choice.
 */
const SETTLE_MS = 2000;

const near = (a: WindowBounds, b: WindowBounds): boolean =>
  Math.abs(a.x - b.x) <= ROUNDING &&
  Math.abs(a.y - b.y) <= ROUNDING &&
  Math.abs(a.width - b.width) <= ROUNDING &&
  Math.abs(a.height - b.height) <= ROUNDING;

/** Where a window lands on a screen when its place is lost: centred, no larger than it. */
function within(bounds: WindowBounds, screen: WindowBounds): WindowBounds {
  const width = Math.min(bounds.width, screen.width);
  const height = Math.min(bounds.height, screen.height);
  return {
    x: screen.x + Math.round((screen.width - width) / 2),
    y: screen.y + Math.round((screen.height - height) / 2),
    width,
    height,
  };
}

export class DetachedWindows {
  private layouts: ScreenLayout[] = [];
  private signature = '';
  private readonly open = new Map<string, Open>();
  /** The places this class gave windows, by window: see `ROUNDING`. */
  private readonly placed = new Map<string, WindowBounds>();
  private leaving = false;
  /** Ends once every write asked for so far is done. */
  private writing: Promise<void> = Promise.resolve();
  /** Until when the screens are settling: see `SETTLE_MS`. */
  private settling = 0;

  constructor(private readonly deps: DetachedDeps) {}

  /** Opens again the windows of the screens there are, for the instances that still exist. */
  async start(exists: (key: string) => boolean): Promise<void> {
    this.layouts = await this.deps.read();
    const screens = this.deps.screens();
    this.signature = this.currentSignature();
    const layout = layoutForScreens(this.layouts, this.signature);
    if (layout === undefined) return;
    const main = this.deps.main();
    if (main && layout.main && onScreen(layout.main, screens)) this.place(MAIN, main, layout.main);
    let opened = false;
    for (const d of layout.detached) {
      if (!exists(d.instanceId) || this.open.has(id(d.instanceId, d.pane))) continue;
      this.openWindow(d.instanceId, d.pane, onScreen(d.bounds, screens) ? d.bounds : undefined);
      opened = true;
    }
    if (opened) this.deps.changed();
  }

  /** The panes of an instance shown in windows of their own. */
  panes(key: string): string[] {
    return [...this.open.values()].filter((o) => o.key === key).map((o) => o.pane);
  }

  detach(key: string, pane: string): void {
    const there = this.open.get(id(key, pane));
    if (there) {
      there.handle.focus();
      return;
    }
    this.openWindow(key, pane, undefined);
    this.save();
    this.deps.changed();
  }

  bringBack(key: string, pane: string): void {
    const there = this.open.get(id(key, pane));
    if (!there) return;
    there.handle.close();
    // A window that was already gone sends no event: it is forgotten here.
    if (this.open.has(id(key, pane))) this.closed(key, pane);
  }

  /** The main window moved or was resized. */
  moved(): void {
    if (this.now() >= this.settling) this.save();
  }

  /** Screens were added, removed or changed. */
  screensChanged(): void {
    const screens = this.deps.screens();
    const signature = this.currentSignature();
    if (signature === this.signature) return;
    this.signature = signature;
    this.settling = this.now() + SETTLE_MS;
    const layout = layoutForScreens(this.layouts, signature);
    const main = this.deps.main();
    if (layout) {
      if (main && layout.main && onScreen(layout.main, screens))
        this.place(MAIN, main, layout.main);
      for (const d of layout.detached) {
        const key = id(d.instanceId, d.pane);
        const there = this.open.get(key);
        if (there && onScreen(d.bounds, screens)) this.place(key, there.handle, d.bounds);
      }
    }
    // What is left on a screen that is gone comes onto the first one.
    const [first] = screens;
    if (first !== undefined) {
      for (const handle of [main, ...[...this.open.values()].map((o) => o.handle)]) {
        if (handle && !onScreen(handle.bounds(), screens)) {
          const key = handle === main ? MAIN : this.keyOf(handle);
          if (key !== undefined) this.place(key, handle, within(handle.bounds(), first));
          else handle.setBounds(within(handle.bounds(), first));
        }
      }
    }
    // A set of screens seen before keeps what was kept for it: right after the
    // change, the windows are not yet where they were put.
    if (layout === undefined) this.save();
    const putBack = () => {
      if (signature === this.signature) this.putBack();
    };
    if (this.deps.later) this.deps.later(SETTLE_MS, putBack);
    else setTimeout(putBack, SETTLE_MS);
  }

  /**
   * The windows again at the places given them, once the screens settled: a
   * window put on a screen of another scale lands elsewhere at first, its
   * place read with the scale of the screen it left.
   */
  private putBack(): void {
    const main = this.deps.main();
    const handles = new Map<string, WindowHandle>();
    if (main) handles.set(MAIN, main);
    for (const [key, o] of this.open) handles.set(key, o.handle);
    for (const [key, handle] of handles) {
      const given = this.placed.get(key);
      if (given !== undefined && !near(handle.bounds(), given)) handle.setBounds(given);
    }
  }

  /**
   * The app quits: the windows still open are kept for the next start. Ends
   * once their places are written.
   */
  async leave(): Promise<void> {
    this.save();
    this.leaving = true;
    await this.writing;
  }

  private openWindow(key: string, pane: string, bounds: WindowBounds | undefined): void {
    const handle = this.deps.open({ key, pane }, bounds, {
      moved: () => {
        // Moved by the system as screens changed: that is handled first.
        if (this.currentSignature() !== this.signature) this.screensChanged();
        else if (this.now() >= this.settling) this.save();
      },
      closed: () => {
        this.closed(key, pane);
      },
    });
    this.open.set(id(key, pane), { key, pane, handle });
    if (bounds !== undefined) this.placed.set(id(key, pane), bounds);
  }

  private currentSignature(): string {
    return screenSignature(this.deps.displays?.() ?? this.deps.screens());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private place(key: string, handle: WindowHandle, bounds: WindowBounds): void {
    handle.setBounds(bounds);
    this.placed.set(key, bounds);
  }

  private keyOf(handle: WindowHandle): string | undefined {
    for (const [key, o] of this.open) if (o.handle === handle) return key;
    return undefined;
  }

  /** Where a window is, or the place it was given if the system only rounded it. */
  private where(key: string, handle: WindowHandle): WindowBounds {
    const now = handle.bounds();
    const given = this.placed.get(key);
    if (given !== undefined && near(now, given)) return given;
    this.placed.delete(key);
    return now;
  }

  private closed(key: string, pane: string): void {
    if (this.leaving) return;
    if (!this.open.delete(id(key, pane))) return;
    this.placed.delete(id(key, pane));
    this.save();
    this.deps.changed();
  }

  private save(): void {
    if (this.leaving) return;
    const main = this.deps.main();
    let layout: ScreenLayout = {
      screens: this.signature,
      ...(main ? { main: this.where(MAIN, main) } : {}),
      detached: [],
    };
    for (const [key, o] of this.open) {
      layout = detach(layout, {
        instanceId: o.key,
        pane: o.pane,
        bounds: this.where(key, o.handle),
      });
    }
    this.layouts = rememberLayout(this.layouts, layout);
    const written = this.deps.write(this.layouts);
    if (written !== undefined) {
      const before = this.writing;
      this.writing = before.then(() => written);
    }
  }
}
