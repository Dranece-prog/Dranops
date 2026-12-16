// Starts the built app in demo mode, with a profile of its own.

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron, type ElectronApplication, type Page } from '@playwright/test';

// No trailing separator: on Windows, \" in a command line escapes the quote.
const appFolder = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const electronPath = createRequire(import.meta.url)('electron') as string;

export interface Running {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly profile: string;
  close(): Promise<void>;
}

export function launchArgs(profile: string, env: Record<string, string> = {}) {
  return {
    executablePath: electronPath,
    args: [appFolder, '--demo'],
    env: { ...process.env, DRANOPS_USER_DATA: profile, ...env } as Record<string, string>,
  };
}

export async function launchDemo(
  env: Record<string, string> = {},
  /** The system's colour scheme rather than the light one Playwright emulates. */
  { systemColours = false } = {},
): Promise<Running> {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'dranops-e2e-'));
  const app = await _electron.launch({
    ...launchArgs(profile, env),
    ...(systemColours ? { colorScheme: null } : {}),
  });
  const page = await app.firstWindow();
  await page.waitForSelector('.instances li');
  return {
    app,
    page,
    profile,
    async close() {
      await app.close();
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

export { appFolder, electronPath };
