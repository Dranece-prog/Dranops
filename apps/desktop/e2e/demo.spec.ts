import { spawn } from 'node:child_process';

import { expect, test } from '@playwright/test';

import { appFolder, electronPath, launchDemo, type Running } from './app.js';

let running: Running | undefined;

test.afterEach(async () => {
  await running?.close();
  running = undefined;
});

test('shows the demo overview, and the detail of the selected instance', async () => {
  running = await launchDemo();
  const { page } = running;
  await expect(page.locator('.banner')).toHaveText(
    'Demo mode: fabricated data, no agent is started.',
  );
  await expect(page.locator('nav.projects')).toContainText('WEB');
  await page.locator('.instances button.row', { hasText: 'WEB-1' }).click();
  const detail = page.locator('.detail-pane');
  await expect(detail).toContainText('Branchfix/WEB-1_checkout-button');
  await expect(detail).toContainText('The button now keeps its width below 400 px');
});

test('receives a status change from the main process', async () => {
  running = await launchDemo();
  const row = running.page.locator('.instances button.row', { hasText: 'WEB-1' });
  await expect(row).toContainText('working');
  // The script asks for a permission 8 s in.
  await expect(row).toContainText('permission', { timeout: 20_000 });
  await expect(running.page.locator('.group-needs-you')).toContainText('WEB-1');
});

test('notifies with the reason when the window is not focused', async () => {
  running = await launchDemo();
  const supported = await running.app.evaluate(({ Notification }) => Notification.isSupported());
  // A Linux runner has no notification service: the app then shows none, by design.
  test.skip(!supported, 'notifications are not supported on this system');
  await running.app.evaluate(({ Notification, BrowserWindow }) => {
    const shown: string[] = [];
    (globalThis as { shown?: string[] }).shown = shown;
    // Recorded instead of shown: a test run leaves nothing on the screen.
    Notification.prototype.show = function (this: Electron.Notification) {
      shown.push(`${this.title} | ${this.body}`);
    };
    BrowserWindow.getAllWindows()[0]?.blur();
  });
  await expect
    .poll(() => running?.app.evaluate(() => (globalThis as { shown?: string[] }).shown), {
      timeout: 25_000,
    })
    .toContain('WEB-1 needs you | asks permission to use Bash');
});

test('switches the interface to French', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('header select').selectOption('fr');
  await expect(page.locator('nav.projects h2').first()).toHaveText('Projets');
  await expect(page.locator('.banner')).toHaveText(
    'Mode démo : données fabriquées, aucun agent n’est lancé.',
  );
});

test('every visible string comes from the translations', async () => {
  running = await launchDemo({ DRANOPS_PSEUDO_TEXT: '1' });
  const { page } = running;
  await page.locator('.instances button.row').first().click();
  // Text outside data elements must be marked as translated.
  const bare = await page.evaluate(() => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent?.trim() ?? '';
      // Symbols on buttons that carry a translated label.
      if (value === '' || /^[\s()·,+×⇹]*$/.test(value)) continue;
      if (node.parentElement?.closest('[data-data]')) continue;
      if (!value.includes('⟦')) found.push(value);
    }
    return found;
  });
  expect(bare).toEqual([]);
});

test('a second launch exits and leaves the first window in place', async () => {
  running = await launchDemo();
  const second = spawn(electronPath, [appFolder, '--demo'], {
    env: { ...process.env, DRANOPS_USER_DATA: running.profile },
    stdio: 'ignore',
  });
  const code = await new Promise<number | null>((resolve) => second.on('exit', resolve));
  expect(code).toBe(0);
  await expect(running.page.locator('.banner')).toBeVisible();
});

test('shows the session in a terminal, which answers what is typed', async () => {
  running = await launchDemo();
  const { page } = running;
  // The terminal styles itself: the page's policy must let it.
  const refused: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) refused.push(message.text());
  });
  // A small screen, as on a CI runner: the terminal must still be in view.
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(800, 600),
  );
  await page.locator('.instances button.row', { hasText: 'WEB-1' }).click();
  const terminal = page.locator('.terminals .xterm-rows');
  await expect(terminal).toContainText('The layout test passes.');
  await page.locator('.terminals .xterm').click();
  await page.keyboard.type('hello');
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText('Demo mode: nothing runs here.');
  expect(refused).toEqual([]);
});

test('opens a shell in the instance folder, pins it, and closes it', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.terminals');
  await panel.getByRole('button', { name: 'New shell' }).click();
  await expect(panel.getByRole('tab', { name: 'api' })).toHaveAttribute('aria-selected', 'true');
  await panel.getByRole('button', { name: 'Pin beside the session' }).click();
  await expect(panel.locator('.terminal-body.split .xterm')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Close this shell' }).click();
  await expect(panel.getByRole('tab')).toHaveCount(1);
});

test('stops a session after asking, and resumes it', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'DOCS-1' }).click();
  const panel = page.locator('.terminals');
  await expect(panel.getByRole('button', { name: 'Archive' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Stop the session' }).click();
  await panel.getByRole('button', { name: 'Stop it: the agent is closed' }).click();
  await expect(panel).toContainText('The session is not open in the app.');
  await panel.getByRole('button', { name: 'Resume here' }).click();
  await expect(panel.locator('.xterm-rows')).toContainText('three sections');
});

test('copies and pastes text with accents through the clipboard, and searches', async () => {
  running = await launchDemo();
  const { page, app } = running;
  // The user's clipboard is put back as it was.
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await page.locator('.instances button.row', { hasText: 'WEB-1' }).click();
    const panel = page.locator('.terminals');
    await panel.locator('.xterm').click();
    await page.keyboard.type('café déjà');
    await panel.getByRole('button', { name: 'Copy all' }).click();
    await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toContain('> café déjà');

    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), 'naïve ü\nsecond');
    await panel.locator('.xterm').click();
    // macOS uses Cmd for the shortcuts, and leaves Ctrl to the program.
    await page.keyboard.press('ControlOrMeta+V');
    const rows = panel.locator('.xterm-rows');
    await expect(rows).toContainText('café déjànaïve ü');
    await expect(rows).toContainText('> second');

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+F' : 'Control+Shift+F');
    const search = panel.getByRole('searchbox', { name: 'Search' });
    await search.fill('layout test');
    await search.press('Enter');
    await expect(panel).not.toContainText('Not found');
    await search.fill('nowhere to be seen');
    await search.press('Enter');
    await expect(panel).toContainText('Not found');
  } finally {
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), saved);
  }
});

test('a terminal still follows its output after it changed height while hidden', async () => {
  running = await launchDemo();
  const { page, app } = running;
  const resizeTo = (height: number) =>
    app.evaluate(
      ({ BrowserWindow }, h) => BrowserWindow.getAllWindows()[0]?.setSize(1000, h),
      height,
    );
  await resizeTo(800);
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.terminals');
  await panel.getByRole('button', { name: 'New shell' }).click();
  const shellTab = panel.getByRole('tab', { name: 'api' });
  await expect(shellTab).toHaveAttribute('aria-selected', 'true');
  const shell = panel.locator('.terminal-surface');
  const id = (await shell.getAttribute('data-terminal')) ?? '';
  // Output the program writes on its own: typing in the terminal would scroll it down.
  const output = (lines: string[]) =>
    page.evaluate(
      async ({ terminal, data }) => {
        const api = (
          window as unknown as { dranops: { invoke: (...args: string[]) => Promise<unknown> } }
        ).dranops;
        await api.invoke('terminal:write', terminal, data);
      },
      { terminal: id, data: lines.map((line) => `${line}\r`).join('') },
    );
  const numbered = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => `line-${String(from + index)}`);
  await output(numbered(1, 40));
  await expect(shell.locator('.xterm-rows')).toContainText('line-40');

  await panel.getByRole('tab', { name: 'Session' }).click();
  await output(numbered(41, 10));
  await resizeTo(740);
  await shellTab.click();
  await expect(shell.locator('.xterm-rows')).toContainText('line-50');
  await output(numbered(51, 40));
  await expect(shell.locator('.xterm-rows')).toContainText('line-90');
});

test('shows messages over the window, without moving the terminals', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'DOCS-1' }).click();
  const before = await page.locator('.terminals').boundingBox();
  // In the demo, archiving is refused with a message.
  await page.locator('.terminals').getByRole('button', { name: 'Stop the session' }).click();
  await page
    .locator('.terminals')
    .getByRole('button', { name: 'Stop it: the agent is closed' })
    .click();
  await page.locator('.terminals').getByRole('button', { name: 'Archive' }).click();
  await expect(page.locator('.messages')).toContainText('demo');
  expect(await page.locator('.terminals').boundingBox()).toEqual(before);
});

test('hides sleeping instances until asked', async () => {
  running = await launchDemo();
  const { page } = running;
  const list = page.locator('section.instances');
  await expect(list).toContainText('DOCS-1');
  await expect(list).not.toContainText('WEB-2');
  await list.getByLabel('Show sleeping instances (1)').check();
  await expect(list).toContainText('WEB-2');
});
