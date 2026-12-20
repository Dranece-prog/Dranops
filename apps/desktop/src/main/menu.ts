// The application menu. On macOS the first menu is the application's own
// (About, Hide, Quit), and text fields copy and paste through the Edit menu's
// roles: without it, Cmd+C and Cmd+V do nothing there.

import type { MenuItemConstructorOptions } from 'electron';

import type { Translate } from '../shared/i18n.js';

export function menuTemplate(
  platform: NodeJS.Platform,
  tr: Translate,
  actions: { readonly longestWait: () => void },
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const view: MenuItemConstructorOptions = {
    label: tr('menu.view'),
    submenu: [
      {
        label: tr('menu.longest-wait'),
        accelerator: 'CmdOrCtrl+Shift+J',
        click: actions.longestWait,
      },
      { label: tr('menu.reload'), role: 'reload' },
      ...(mac
        ? []
        : [{ type: 'separator' } as const, { label: tr('menu.quit'), role: 'quit' } as const]),
    ],
  };
  return mac ? [{ role: 'appMenu' }, { role: 'editMenu' }, view] : [view];
}
