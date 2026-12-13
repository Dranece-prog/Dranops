import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { APP_ID, appUserModelId } from './identity.js';

describe('appUserModelId', () => {
  it("is the installer's id once packaged, which its Start menu shortcut carries", () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { build: { appId: string } };
    expect(manifest.build.appId).toBe(APP_ID);
    expect(appUserModelId(true, 'C:\\Apps\\Dranops\\Dranops.exe')).toBe(APP_ID);
  });

  it('is the executable in development, which has no shortcut: Windows drops the toasts otherwise', () => {
    const exe = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe';
    expect(appUserModelId(false, exe)).toBe(exe);
  });
});
