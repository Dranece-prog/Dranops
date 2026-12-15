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
  main(): WindowHandle | undefined;
  read(): Promise<ScreenLayout[]>;
  write(layouts: ScreenLayout[]): void;
  /** The set of detached terminals changed: the main window shows it. */
  changed(): void;
}

interface Open {
  readonly key: string;
  readonly pane: string;
  readonly handle: WindowHandle;
}

const id = (key: string, pane: string) => `${key}\n${pane}`;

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
  private leaving = false;

  constructor(private readonly deps: DetachedDeps) {}

  /** Opens again the windows of the screens there are, for the instances that still exist. */
  async start(exists: (key: string) => boolean): Promise<void> {
    this.layouts = await this.deps.read();
    const screens = this.deps.screens();
    this.signature = screenSignature(screens);
    const layout = layoutForScreens(this.layouts, this.signature);
    if (layout === undefined) return;
    const main = this.deps.main();
    if (main && layout.main && onScreen(layout.main, screens)) main.setBounds(layout.main);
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
    this.save();
  }

  /** Screens were added, removed or changed. */
  screensChanged(): void {
    const screens = this.deps.screens();
    const signature = screenSignature(screens);
    if (signature === this.signature) return;
    this.signature = signature;
    const layout = layoutForScreens(this.layouts, signature);
    const main = this.deps.main();
    if (layout) {
      if (main && layout.main && onScreen(layout.main, screens)) main.setBounds(layout.main);
      for (const d of layout.detached) {
        const there = this.open.get(id(d.instanceId, d.pane));
        if (there && onScreen(d.bounds, screens)) there.handle.setBounds(d.bounds);
      }
    }
    // What is left on a screen that is gone comes onto the first one.
    const [first] = screens;
    if (first !== undefined) {
      for (const handle of [main, ...[...this.open.values()].map((o) => o.handle)]) {
        if (handle && !onScreen(handle.bounds(), screens)) {
          handle.setBounds(within(handle.bounds(), first));
        }
      }
    }
    this.save();
  }

  /** The app quits: the windows still open are kept for the next start. */
  leave(): void {
    this.save();
    this.leaving = true;
  }

  private openWindow(key: string, pane: string, bounds: WindowBounds | undefined): void {
    const handle = this.deps.open({ key, pane }, bounds, {
      moved: () => {
        // Moved by the system as screens changed: that is handled first.
        if (screenSignature(this.deps.screens()) !== this.signature) this.screensChanged();
        else this.save();
      },
      closed: () => {
        this.closed(key, pane);
      },
    });
    this.open.set(id(key, pane), { key, pane, handle });
  }

  private closed(key: string, pane: string): void {
    if (this.leaving) return;
    if (!this.open.delete(id(key, pane))) return;
    this.save();
    this.deps.changed();
  }

  private save(): void {
    if (this.leaving) return;
    const main = this.deps.main();
    let layout: ScreenLayout = {
      screens: this.signature,
      ...(main ? { main: main.bounds() } : {}),
      detached: [],
    };
    for (const o of this.open.values()) {
      layout = detach(layout, { instanceId: o.key, pane: o.pane, bounds: o.handle.bounds() });
    }
    this.layouts = rememberLayout(this.layouts, layout);
    this.deps.write(this.layouts);
  }
}
