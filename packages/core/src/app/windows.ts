// The app's windows on the user's screens: where the main window was, and the
// terminals detached into windows of their own. Remembered per set of screens,
// so a laptop on its desk and on the move each find their own arrangement.

export interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A terminal of an instance in a window of its own. */
export interface DetachedWindow {
  readonly instanceId: string;
  /** `session`, or one of the instance's shells by id. */
  readonly pane: string;
  readonly bounds: WindowBounds;
}

export interface ScreenLayout {
  /** The set of screens it is for, as `screenSignature` names it. */
  readonly screens: string;
  readonly main?: WindowBounds;
  readonly detached: readonly DetachedWindow[];
}

/** A name for a set of screens, the same whatever order they are listed in. */
export function screenSignature(screens: readonly WindowBounds[]): string {
  return screens
    .map((s) => `${String(s.x)},${String(s.y)},${String(s.width)}x${String(s.height)}`)
    .sort()
    .join(';');
}

/** The strip along a window's top that must stay on a screen to grab it. */
const TITLE_HEIGHT = 40;
const TITLE_WIDTH = 100;

/** True when enough of the window's top is on one of the screens to move it. */
export function onScreen(bounds: WindowBounds, screens: readonly WindowBounds[]): boolean {
  return screens.some((s) => {
    const across = Math.min(bounds.x + bounds.width, s.x + s.width) - Math.max(bounds.x, s.x);
    const down = Math.min(bounds.y + TITLE_HEIGHT, s.y + s.height) - Math.max(bounds.y, s.y);
    return across >= TITLE_WIDTH && down >= TITLE_HEIGHT / 2;
  });
}

export function layoutForScreens(
  layouts: readonly ScreenLayout[],
  screens: string,
): ScreenLayout | undefined {
  return layouts.find((l) => l.screens === screens);
}

export function rememberLayout(
  layouts: readonly ScreenLayout[],
  layout: ScreenLayout,
): ScreenLayout[] {
  const at = layouts.findIndex((l) => l.screens === layout.screens);
  if (at < 0) return [...layouts, layout];
  return layouts.map((l, i) => (i === at ? layout : l));
}

/** A terminal detached, or moved if it already is. */
export function detach(layout: ScreenLayout, window: DetachedWindow): ScreenLayout {
  const others = layout.detached.filter(
    (d) => d.instanceId !== window.instanceId || d.pane !== window.pane,
  );
  return { ...layout, detached: [...others, window] };
}

/** A detached terminal back in the main window. */
export function reattach(layout: ScreenLayout, instanceId: string, pane: string): ScreenLayout {
  const kept = layout.detached.filter((d) => d.instanceId !== instanceId || d.pane !== pane);
  return kept.length === layout.detached.length ? layout : { ...layout, detached: kept };
}
