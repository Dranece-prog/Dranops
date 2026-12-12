// The id Windows files the app's notifications under.

/** The installer's id: its Start menu shortcut carries it. */
export const APP_ID = 'org.dranops.desktop';

/**
 * Windows shows the toasts of a desktop app only when a Start menu shortcut
 * carries its id. A development build has none, so it uses its executable's
 * path, which Windows accepts without a shortcut.
 */
export function appUserModelId(packaged: boolean, execPath: string): string {
  return packaged ? APP_ID : execPath;
}
