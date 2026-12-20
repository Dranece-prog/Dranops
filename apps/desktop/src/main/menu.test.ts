import { describe, expect, it } from 'vitest';

import { translator } from '../shared/i18n.js';
import { menuTemplate } from './menu.js';

const tr = translator('en');
const noop = () => undefined;

describe('menuTemplate', () => {
  it("on macOS starts with the application's menu and has the Edit menu text fields need", () => {
    const menu = menuTemplate('darwin', tr, { longestWait: noop });
    expect(menu.map((m) => m.role ?? m.label)).toEqual(['appMenu', 'editMenu', 'View']);
    // Quitting is in the application's menu there.
    const view = menu[2]?.submenu;
    expect(Array.isArray(view) && view.some((item) => item.role === 'quit')).toBe(false);
  });

  it('elsewhere has the View menu only, with Quit in it', () => {
    const menu = menuTemplate('win32', tr, { longestWait: noop });
    expect(menu.map((m) => m.role ?? m.label)).toEqual(['View']);
    const view = menu[0]?.submenu;
    expect(Array.isArray(view) && view.map((item) => item.role ?? item.label)).toEqual([
      'Go to the longest wait',
      'reload',
      undefined,
      'quit',
    ]);
  });
});
