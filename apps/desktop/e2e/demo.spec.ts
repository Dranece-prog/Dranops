import { spawn } from 'node:child_process';

import { expect, test, type Page } from '@playwright/test';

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
  await page.locator('.instances button.row[data-key="demo-0001"]').click();
  const detail = page.locator('.detail-pane');
  await expect(detail).toContainText('Branchfix/WEB-1_checkout-button');
  await expect(detail).toContainText('The button now keeps its width below 400 px');
});

test('receives a status change from the main process', async () => {
  running = await launchDemo();
  const row = running.page.locator('.instances button.row[data-key="demo-0001"]');
  await expect(row).toContainText('working');
  // The script asks for a permission 8 s in.
  await expect(row).toContainText('permission', { timeout: 20_000 });
  await expect(running.page.locator('.group-needs-you')).toContainText('WEB-1');
  // Its master's row says so too, and names it.
  await expect(running.page.locator('.instances button.row[data-key="demo-0007"]')).toContainText(
    'needs you: WEB-1',
  );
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

/** Text outside data elements that is not marked as translated. */
function untranslated(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent?.trim() ?? '';
      // Symbols on buttons that carry a translated label.
      if (value === '' || /^[\s()·,+×⇹⧉—↑↓▶⋯✓✗!]*$/.test(value)) continue;
      if (node.parentElement?.closest('[data-data]')) continue;
      if (!value.includes('⟦')) found.push(value);
    }
    return found;
  });
}

test('every visible string comes from the translations', async () => {
  running = await launchDemo({ DRANOPS_PSEUDO_TEXT: '1' });
  const { page } = running;
  await page.locator('.instances button.row').first().click();
  const bareText = () => untranslated(page);
  expect(await bareText()).toEqual([]);
  // An instance following a workflow.
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  await expect(page.locator('.workflow-panel')).toBeVisible();
  expect(await bareText()).toEqual([]);
  // A ticket with branches and a pull request, and its list with something hidden.
  await page.locator('.ticket-row', { hasText: 'SHOP-41' }).click();
  await expect(page.locator('.ticket-detail .pulls')).toBeVisible();
  expect(await bareText()).toEqual([]);
  // The launch card, with what the start would do and why it would be refused.
  await page.locator('.ticket-detail .action.primary').click();
  await expect(page.locator('.dispatch .blockers')).toBeVisible();
  expect(await bareText()).toEqual([]);
  // A workflow on the card, and the template editor.
  await page.locator('.workflow-choice select').first().selectOption('shipped-critical');
  await expect(page.locator('.workflow-choice .workflow-steps')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await page.locator('.workflow-choice button').click();
  await expect(page.locator('.template-editor')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await page.locator('.template-editor .dialog-actions .action').first().click();
  // The agents window, its list and its form.
  await page.locator('.dispatch .dialog-actions .action').first().click();
  // A master: its feature in the detail, and the dialog that starts one.
  await page.locator('.instances button.row', { hasText: 'Checkout redesign' }).click();
  await expect(page.locator('.feature')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await page.locator('header .action', { hasText: 'New master' }).click();
  const masterDialog = page.getByRole('dialog', { name: 'New master' });
  await expect(masterDialog).toBeVisible();
  expect(await bareText()).toEqual([]);
  await masterDialog.locator('.action', { hasText: 'Cancel' }).click();
  // A support session: its request in the detail, and the dialog that starts one.
  await page.locator('.track-support button.row').click();
  await expect(page.locator('.support-panel')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await page.locator('header .action', { hasText: 'New support request' }).click();
  const supportDialog = page.getByRole('dialog', { name: 'New support request' });
  await supportDialog.locator('textarea').nth(1).fill('app 1');
  await expect(supportDialog.locator('.problem')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await supportDialog.locator('.support-template .action').click();
  expect(await bareText()).toEqual([]);
  await supportDialog.locator('.action', { hasText: 'Cancel' }).click();
  await page.locator('header .action', { hasText: 'Journal' }).click();
  await expect(page.locator('.journal-dialog')).toContainText('Waiting today');
  expect(await bareText()).toEqual([]);
  await page.locator('.journal-dialog .action', { hasText: 'Previous day' }).click();
  await expect(page.locator('.journal-dialog')).not.toContainText('Waiting today');
  expect(await bareText()).toEqual([]);
  await page.locator('.journal-dialog .action', { hasText: 'Close' }).click();
  await page.locator('header .action', { hasText: 'Agents' }).click();
  await expect(page.locator('.dialog.agents .proposals')).toBeVisible();
  expect(await bareText()).toEqual([]);
  await page.locator('.dialog.agents .proposals button').first().click();
  await expect(page.locator('.agent-form')).toBeVisible();
  expect(await bareText()).toEqual([]);
});

test('the welcome and every settings section come from the translations', async () => {
  running = await launchDemo({ DRANOPS_PSEUDO_TEXT: '1', DRANOPS_DEMO_FIRST_RUN: '1' });
  const { page } = running;
  await expect(page.locator('.dialog.welcome .check-missing').first()).toBeVisible();
  expect(await untranslated(page)).toEqual([]);
  await page.locator('.dialog.welcome .action.primary').click();
  await expect(page.locator('.dialog.settings .check').first()).toBeVisible();
  for (const tab of await page.locator('.settings-tab').all()) {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    expect(await untranslated(page)).toEqual([]);
  }
});

test("changes an instance's workflow, and saves it as a template for the editor", async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.workflow-panel');
  await expect(panel).toContainText('Ticket stage: Execution');
  await expect(panel.getByLabel('Mode of implementation')).toBeDisabled();
  await panel.getByLabel('Mode of review').selectOption('human');
  await expect(panel.getByLabel('Mode of review')).toHaveValue('human');
  await panel.getByLabel('Model of unit-tests').selectOption('opus');
  await expect(panel.getByLabel('Model of unit-tests')).toHaveValue('opus');
  await panel.getByLabel('Template name').fill('API flow');
  await panel.getByRole('button', { name: 'Save as template' }).click();
  // The editor, from the launch card of a ticket.
  await page.locator('.ticket-row', { hasText: 'SHOP-41' }).click();
  await page.locator('.ticket-detail .action.primary').click();
  await page.locator('.dispatch').getByRole('button', { name: 'Edit templates' }).click();
  const editor = page.locator('.template-editor');
  await editor.getByLabel('Template', { exact: true }).selectOption({ label: 'API flow' });
  await expect(editor.getByLabel('Mode of review')).toHaveValue('human');
  await editor.getByRole('button', { name: 'Add a step' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toContainText('Template saved.');
  await editor.getByLabel('Name', { exact: true }).fill('');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByRole('alert')).toContainText('A template needs a name.');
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
  await page.locator('.instances button.row[data-key="demo-0001"]').click();
  const terminal = page.locator('.terminals .xterm-rows');
  await expect(terminal).toContainText('The layout test passes.');
  await page.locator('.terminals .xterm').click();
  await page.keyboard.type('hello');
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText('Demo mode: nothing runs here.');
  expect(refused).toEqual([]);
});

test('opens a shell in the instance folder, places it beside the tabs, and closes it', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.terminals');
  await panel.getByRole('button', { name: 'New shell' }).click();
  await expect(panel.getByRole('tab', { name: 'api' })).toHaveAttribute('aria-selected', 'true');
  await panel.getByRole('button', { name: 'Show beside the tabs' }).click();
  await expect(panel.locator('.layout-split.split-row .xterm')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Close this shell' }).click();
  await expect(panel.getByRole('tab')).toHaveCount(1);
  await expect(panel.locator('.layout-split')).toHaveCount(0);
});

test('arranges terminals in a tree: drop another instance on an edge, resize, put back', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.terminals');
  await panel.getByRole('button', { name: 'New shell' }).click();
  await panel.getByRole('button', { name: 'Show beside the tabs' }).click();
  const shellPane = panel.locator('.layout-pane').nth(1);
  // WEB-1's session, dragged from the list onto the bottom edge of the shell.
  const box = await shellPane.boundingBox();
  if (box === null) throw new Error('no pane');
  await page
    .locator('.instances button.row', { hasText: 'WEB-1' })
    .dragTo(shellPane, { targetPosition: { x: box.width / 2, y: box.height - 8 } });
  await expect(panel.locator('.layout-split.split-column .xterm')).toHaveCount(2);
  await expect(panel.locator('.layout-split.split-column .xterm-rows').last()).toContainText(
    'The layout test passes.',
  );
  // The handle between the tabs and the column moves.
  const cells = panel.locator('.layout-split.split-row > .layout-cell');
  const before = (await cells.first().boundingBox())?.width ?? 0;
  const handle = panel.locator('.layout-split.split-row > .layout-handle');
  const at = await handle.boundingBox();
  if (at === null) throw new Error('no handle');
  await page.mouse.move(at.x + 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 82, at.y + at.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await cells.first().boundingBox())?.width ?? 0)
    .toBeGreaterThan(before + 40);
  // Put back: the instance's pane goes, the shell stays beside the tabs.
  await panel
    .locator('.pane-bar', { hasText: 'WEB-1' })
    .getByRole('button', { name: 'Put back' })
    .click();
  await expect(panel.locator('.layout-split.split-column')).toHaveCount(0);
  await expect(panel.locator('.layout-split.split-row .xterm')).toHaveCount(2);
});

test('a terminal goes into a window of its own, and comes back when it is closed', async () => {
  running = await launchDemo();
  const { app, page } = running;
  await page.locator('.instances button.row', { hasText: 'API-1' }).click();
  const panel = page.locator('.terminals');
  const opened = app.waitForEvent('window');
  await panel.getByRole('button', { name: 'Open in a window of its own' }).click();
  const own = await opened;
  await expect(own.locator('.xterm-rows')).toContainText('Rate limit the login endpoint.');
  await expect(own.locator('.pane-bar')).toContainText('API-1');
  await expect(panel).toContainText('This terminal is in a window of its own.');
  await expect(panel.locator('.xterm')).toHaveCount(0);
  // Typing in the window of its own reaches the same session.
  await own.locator('.xterm').click();
  await own.keyboard.type('hello');
  await own.keyboard.press('Enter');
  await expect(own.locator('.xterm-rows')).toContainText('Demo mode: nothing runs here.');
  await own.close();
  await expect(panel).not.toContainText('This terminal is in a window of its own.');
  await expect(panel.locator('.xterm-rows')).toContainText('Demo mode: nothing runs here.');
});

test('the welcome says what is missing, and the settings show the setup check', async () => {
  running = await launchDemo({ DRANOPS_DEMO_FIRST_RUN: '1' }, { systemColours: true });
  const { page } = running;
  const welcome = page.getByRole('dialog', { name: 'Welcome to Dranops' });
  await expect(welcome).toContainText('GitHub CLI');
  await expect(welcome).toContainText('https://cli.github.com');
  await welcome.getByRole('button', { name: 'Configure' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.locator('.check-missing').first()).toContainText('gh auth login');
  // Appearance: the theme is kept, and the sections are reached from the palette too.
  await settings.getByRole('button', { name: 'Appearance' }).click();
  await settings.getByLabel('Theme').selectOption('dark');
  await expect(settings.getByLabel('Theme')).toHaveValue('dark');
  await expect
    .poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
    .toBe(true);
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(settings).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog', { name: 'Find' }).getByRole('textbox').fill('settings integ');
  await page.keyboard.press('Enter');
  await expect(settings.locator('h3')).toHaveText('Integrations');
  await expect(settings).toContainText('example-owner/web-shop');
  await page.keyboard.press('Escape');
  // Answered, the welcome does not come back in this run.
  await expect(welcome).toHaveCount(0);
});

test('the welcome can be told not to show again', async () => {
  running = await launchDemo({ DRANOPS_DEMO_FIRST_RUN: '1' });
  const { page } = running;
  const welcome = page.getByRole('dialog', { name: 'Welcome to Dranops' });
  await welcome.getByRole('button', { name: "Don't show again" }).click();
  await expect(welcome).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);
});

test('the palette reaches an instance and an action by a few letters', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Find' });
  await palette.getByRole('textbox').fill('api-1 rate');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(page.locator('.detail h2')).toContainText('API-1');
  // From inside a terminal too.
  await page.locator('.terminals .xterm').click();
  await page.keyboard.press('ControlOrMeta+k');
  await palette.getByRole('textbox').fill('journ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.journal-dialog')).toContainText('Journal of');
});

test('the palette reaches a note, shown on its ticket', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Find' });
  await palette.getByRole('textbox').fill('overflows');
  await expect(palette.getByRole('option').first()).toContainText('Note');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  const detail = page.locator('.ticket-detail');
  await expect(detail.locator('h2')).toContainText('WEB-1');
  await expect(detail.locator('.note-list')).toContainText(
    'Agent: The button overflows below 360 px: its label has to wrap.',
  );
});

test('the journal and a ticket go into windows of their own', async () => {
  running = await launchDemo();
  const { app, page } = running;
  // The journal: its window shows today's work; the header's button brings it to the front.
  await page.locator('header .action', { hasText: 'Journal' }).click();
  let opened = app.waitForEvent('window');
  await page
    .locator('.journal-dialog')
    .getByRole('button', { name: 'Open in a window of its own' })
    .click();
  const journal = await opened;
  await expect(journal.locator('.journal-window')).toContainText('Waiting today');
  await expect(page.locator('.journal-dialog')).toHaveCount(0);
  await page.locator('header .action', { hasText: 'Journal' }).click();
  await expect(page.locator('.journal-dialog')).toHaveCount(0);
  // An entry added there is kept.
  await journal.getByPlaceholder('What to remember').fill('Call the vendor');
  await journal.getByRole('button', { name: 'Add' }).click();
  await expect(journal.locator('.journal-window')).toContainText('Call the vendor');
  await journal.close();
  await page.locator('header .action', { hasText: 'Journal' }).click();
  await expect(page.locator('.journal-dialog')).toContainText('Call the vendor');
  await page.keyboard.press('Escape');
  // A ticket: the main window says where it is, and brings it back.
  await page.locator('.ticket-row', { hasText: 'SHOP-41' }).click();
  opened = app.waitForEvent('window');
  await page
    .locator('.view-tools')
    .getByRole('button', { name: 'Open in a window of its own' })
    .click();
  const ticket = await opened;
  await expect(ticket.locator('.ticket-detail')).toContainText('SHOP-41');
  await expect(page.locator('.detail.elsewhere')).toContainText('in a window of its own');
  const closed = ticket.waitForEvent('close');
  await page.getByRole('button', { name: 'Bring it back here' }).click();
  await closed;
  await expect(page.locator('.ticket-detail')).toContainText('SHOP-41');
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
    await page.locator('.instances button.row[data-key="demo-0001"]').click();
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

test('sessions started outside Dranops: one to adopt or bring to front, ended ones folded', async () => {
  running = await launchDemo();
  const { page } = running;
  const list = page.locator('section.instances');
  const folded = list.locator('details.group-outside');
  await expect(folded.locator('summary')).toHaveText('1 ended session started outside Dranops');
  await expect(folded.locator('button.row')).toBeHidden();
  await folded.locator('summary').click();
  await folded.locator('button.row', { hasText: 'Trying a stricter linter' }).click();
  const detail = page.locator('.detail-pane');
  await expect(detail).toContainText('Started outside Dranops');
  // Its project's open tickets are offered; it has no window left to bring up.
  await expect(detail.getByRole('combobox')).toContainText('WEB-1');
  await expect(detail.getByRole('button', { name: 'Bring its window to the front' })).toHaveCount(
    0,
  );
  await list.locator('button.row[data-key="demo-session-0005"]').click();
  await detail.getByRole('button', { name: 'Bring its window to the front' }).click();
  await expect(page.locator('.messages')).toContainText('demo');
  await detail.getByRole('button', { name: 'Adopt', exact: true }).click();
  await expect(page.locator('.messages')).toContainText('demo');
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

test('filters the tickets, counts the hidden ones, and shows a ticket with its links', async () => {
  running = await launchDemo();
  const { page } = running;
  const panel = page.locator('.ticket-panel');
  await expect(panel).toContainText('example-owner/web-shop');
  await expect(panel).toContainText('synced 3h ago');
  // The default filter hides the closed tickets.
  await expect(panel.locator('.tickets')).not.toContainText('SHOP-38');
  await expect(panel).toContainText('2 hidden');
  const filter = panel.getByRole('searchbox');
  await filter.fill('state:open label:bug -label:wontfix');
  await filter.press('Enter');
  await expect(panel.locator('.tickets li')).toHaveCount(1);
  await expect(panel.locator('.tickets')).toContainText('SHOP-41');
  await expect(panel).toContainText('8 hidden');
  await panel.getByRole('button', { name: 'show all' }).click();
  await expect(panel.locator('.tickets li')).toHaveCount(9);
  await panel.getByRole('button', { name: 'filter again' }).click();
  await expect(panel.locator('.tickets li')).toHaveCount(1);
  // A filter that cannot be read is said so, and not kept.
  await filter.fill('owner:me');
  await expect(panel.locator('.filter-error')).toContainText('Unknown filter');

  await panel.locator('.ticket-row', { hasText: 'SHOP-41' }).click();
  const detail = page.locator('.ticket-detail');
  await expect(detail).toContainText('Cart total wrong with two discounts');
  await expect(detail).toContainText('fix/SHOP-41_cart-total (local and on origin)');
  await expect(detail).toContainText('fix/SHOP-41-rounding (on origin only)');
  await expect(detail).toContainText('#57 SHOP-41: cart total with two discounts (open, draft)');

  // Syncing is the only way the list gets younger.
  await panel.getByRole('button', { name: 'Sync', exact: true }).click();
  await expect(panel).toContainText(/synced \d+s ago/);
});

test('the launch card shows what a start would do, and keeps its choices when refused', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.ticket-row', { hasText: 'SHOP-41' }).click();
  await page.locator('.ticket-detail').getByRole('button', { name: 'Start a session' }).click();
  const card = page.getByRole('dialog', { name: 'Start a session' });
  const start = card.getByRole('button', { name: 'Start', exact: true });
  // Two live branches: the start would be refused until one is chosen.
  await expect(card.locator('.blockers')).toContainText('Several branches exist for SHOP-41');
  await expect(start).toBeDisabled();
  await card.getByLabel('Branch', { exact: true }).fill('fix/SHOP-41_cart-total');
  await expect(card.locator('.plan')).toContainText(
    'in a new worktree in C:\\Users\\user\\.dranops\\worktrees\\WEB, on branch fix/SHOP-41_cart-total',
  );
  await expect(start).toBeEnabled();
  // Fetching is asked for, never done by the check.
  await card.getByRole('button', { name: 'Fetch origin for WEB' }).click();
  await expect(card.locator('.preview')).toContainText('Origin fetched for WEB.');
  await card.getByLabel('Job', { exact: true }).selectOption('review');
  await card.getByLabel('Effort', { exact: true }).selectOption('high');
  // The demo starts nothing: the refusal brings the card back as it was.
  await start.click();
  await expect(page.locator('.notice')).toHaveText('Not available in demo mode.');
  await expect(card.getByLabel('Branch', { exact: true })).toHaveValue('fix/SHOP-41_cart-total');
  await expect(card.getByLabel('Job', { exact: true })).toHaveValue('review');
  await expect(card.getByLabel('Effort', { exact: true })).toHaveValue('high');
});

test('a review shares the branch the development instance holds', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.ticket-row', { hasText: 'WEB-1' }).click();
  await page.locator('.ticket-detail').getByRole('button', { name: 'Start a session' }).click();
  const card = page.getByRole('dialog', { name: 'Start a session' });
  await expect(card.locator('.blockers')).toContainText('git cannot check it out twice');
  await card.getByLabel('Job', { exact: true }).selectOption('review');
  await expect(card.locator('.plan')).toContainText('on no branch, at fix/WEB-1_checkout-button');
  await expect(card.locator('.warnings')).toContainText('cannot commit on it');
  await expect(card.locator('.blockers')).toHaveCount(0);
});

test('a ticket across two sides proposes one instance per side', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.ticket-row', { hasText: 'DOCS-1' }).click();
  await page.locator('.ticket-detail').getByRole('button', { name: 'Start a session' }).click();
  const card = page.getByRole('dialog', { name: 'Start a session' });
  await expect(card.locator('.preview')).toContainText(
    'Ubuntu is stopped: its branches are read when the session starts it.',
  );
  await expect(card.locator('.left-out')).toContainText('WEB is on another side');
  await card.getByRole('button', { name: 'Prepare it' }).click();
  await expect(card.getByLabel('Project', { exact: true })).toHaveValue('WEB');
  await expect(card.getByLabel('Ticket', { exact: true })).toHaveValue('DOCS-1');
  await expect(card.locator('.plan')).toContainText('WEB');
});

test('creates a proposed agent after review, and changes its model', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Agents' });
  await expect(dialog).toContainText('Your agents');
  const proposed = dialog.locator('.proposals li', { hasText: 'documenter' });
  await proposed.getByRole('button', { name: 'Review and create' }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('documenter');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.notice')).toHaveText('Agent documenter saved.');
  await expect(dialog.locator('.proposals')).not.toContainText('documenter');
  const row = dialog.locator('.agent-list li', { hasText: 'documenter' });
  await row.getByRole('button', { name: 'Change' }).click();
  await dialog.getByLabel('Model', { exact: true }).fill('haiku');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.locator('.agent-list li', { hasText: 'documenter' })).toContainText('haiku');
});

test("an agent's proposals wait for the user, who reviews, approves or rejects them", async () => {
  running = await launchDemo();
  const { page } = running;
  const cards = page.locator('.cards');
  await expect(cards).toContainText('Proposed by agents');
  const dispatch = cards.locator('li', { hasText: 'WEB-2' });
  await expect(dispatch).toContainText('an analysis first would help');
  // Review opens the launch card filled with the proposal, to be read and changed.
  await dispatch.getByRole('button', { name: 'Review' }).click();
  const launch = page.getByRole('dialog', { name: 'Start a session' });
  await expect(launch.getByLabel('Job', { exact: true })).toHaveValue('analyse');
  await launch.getByRole('button', { name: 'Cancel' }).click();
  await expect(dispatch).toBeVisible();
  // An agent proposal opens the agent form; creating it approves the card.
  const agent = cards.locator('li', { hasText: 'api-reviewer' });
  await agent.getByRole('button', { name: 'Review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Agents' });
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('api-reviewer');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.notice')).toHaveText('Agent api-reviewer saved.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(cards.locator('li', { hasText: 'api-reviewer' })).toHaveCount(0);
  // Rejected: the card goes, and the agent reads that it was rejected.
  await expect(cards.locator('.badge')).toHaveText('3');
  await dispatch.getByRole('button', { name: 'Reject' }).click();
  await expect(page.locator('.notice')).toHaveText('Proposal rejected: the agent is told.');
  await expect(dispatch).toHaveCount(0);
  await expect(cards.locator('.badge')).toHaveText('2');
});

test('a support session’s command runs on a click, and its result goes back through the filter', async () => {
  running = await launchDemo();
  const { page } = running;
  const cards = page.locator('.cards');
  const read = cards.locator('li', { hasText: 'tail -n 3 /var/log/orders/worker.log' });
  await expect(read.locator('pre.command')).toHaveText('tail -n 3 /var/log/orders/worker.log');
  await expect(read).toContainText('Reads only');
  const write = cards.locator('li', { hasText: 'systemctl restart orders-worker' });
  await expect(write.locator('.tag.writes')).toHaveText('Changes something');
  await page.locator('.track-support button.row').click();
  // No terminal to app-1 yet: the first click opens one, and types nothing in it.
  const run = read.getByRole('button', { name: 'Run in app-1' });
  await run.click();
  await expect(page.locator('.notice')).toHaveText(
    'The terminal to app-1 is opening: log in there, then run the command again.',
  );
  await run.click();
  await expect(page.locator('.notice')).toHaveText('Typed in the terminal of app-1.');
  await expect(read).toHaveCount(0);
  const runs = page.locator('.support-runs');
  await expect(runs.locator('.run pre.command')).toHaveText('tail -n 3 /var/log/orders/worker.log');
  await runs.getByRole('button', { name: 'Send the result' }).click();
  await expect(runs).toContainText('Sent, exit code 0.');
  await expect(runs).toContainText('password, line 2');
  // Off, the filter says so, and what is sent goes as it is.
  const filter = runs.getByLabel('Mask secrets before sending');
  await filter.uncheck();
  await expect(runs.locator('p.warning').first()).toContainText('The filter is off');
  await runs.getByRole('button', { name: 'Send the result' }).click();
  await expect(runs).toContainText('Sent without the filter.');
  await filter.check();
  await expect(runs.locator('p.warning', { hasText: 'The filter is off' })).toHaveCount(0);
  await runs.getByRole('button', { name: 'Send the result' }).click();
  await expect(runs).toContainText('password, line 2');
  // A selection goes the same way, from a server's terminal or a local one.
  const terminals = page.locator('.terminals');
  const sendSelection = terminals.getByRole('button', { name: 'Send the selection to the agent' });
  await sendSelection.click();
  await expect(page.locator('.notice')).toHaveText('Select text in the terminal first.');
  // Typed at the prompt, the line is on screen whatever the window's height;
  // dragging over it selects it, as a user does.
  await terminals.locator('.xterm').click();
  await page.keyboard.type('DB_PASSWORD=typed-only-value-18');
  const line = terminals.locator('.xterm-rows > div', { hasText: 'typed-only-value-18' }).last();
  const box = await line.boundingBox();
  if (!box) throw new Error('the log line is not on screen');
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await sendSelection.click();
  await expect(page.locator('.notice')).toHaveText('Selection sent to the agent.');
  await expect(page.locator('.messages')).toContainText('password, line 1');
  await terminals.getByRole('button', { name: 'New shell' }).click();
  await sendSelection.click();
  await expect(page.locator('.notice')).toHaveText('Select text in the terminal first.');
});

test("a ticket's session runs as the project manager unless the user starts without it", async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.ticket-row', { hasText: 'WEB-2' }).click();
  await page.locator('.ticket-detail').getByRole('button', { name: 'Start a session' }).click();
  const card = page.getByRole('dialog', { name: 'Start a session' });
  await expect(card.locator('.preview')).toContainText('Runs as the agent project-manager.');
  await card.getByLabel('Without the project manager').check();
  await expect(card.locator('.preview')).not.toContainText('project-manager');
  await card.getByLabel('Job', { exact: true }).selectOption('review');
  await card.getByLabel('Without the project manager').waitFor({ state: 'detached' });
});

test('a free session, with no project, is listed and marked', async () => {
  running = await launchDemo();
  const row = running.page.locator('.instances button.row', { hasText: 'Release checklist' });
  await expect(row.locator('.tag')).toHaveText('free');
  await row.click();
  await expect(running.page.locator('.detail')).toContainText(
    'C:\\Users\\user\\.dranops\\free\\demo-000',
  );
});

test('a support session has a track of its own, its request, and opens its servers’ terminals', async () => {
  running = await launchDemo();
  const { page } = running;
  // A runner's short window: the form's buttons must still be reached over the dock.
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(1024, 728),
  );
  const track = page.locator('.track-support');
  await expect(track.locator('h3')).toHaveText('Support (1)');
  await expect(page.locator('.group', { hasText: 'Orders stay pending' })).toHaveCount(0);
  await track.locator('button.row', { hasText: 'HD-42 · Orders stay pending' }).click();
  const panel = page.locator('.support-panel');
  await expect(panel).toContainText('Email');
  await expect(panel).toContainText('production');
  await panel.locator('li', { hasText: 'db-1' }).getByRole('button').click();
  await expect(page.locator('.terminals').getByRole('tab', { name: 'db-1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // The form: nothing starts until the request is complete.
  await page.locator('header .action', { hasText: 'New support request' }).click();
  const dialog = page.getByRole('dialog', { name: 'New support request' });
  const start = dialog.locator('.action', { hasText: 'Start' });
  await expect(start).toBeDisabled();
  await dialog.locator('textarea').first().fill('Orders stay pending');
  await dialog.locator('input').nth(1).fill('production');
  await dialog.locator('textarea').nth(1).fill('app-1\ndeploy@db-1');
  await expect(start).toBeEnabled();
  // Each session works in its own clone of the template; the demo changes no setting.
  const template = dialog.locator('.support-template');
  await expect(template).toContainText(
    'Each session works in its own clone of /home/user/support-kb (Ubuntu (WSL)). Prepared by: ./prepare.sh',
  );
  await template.getByRole('button', { name: 'Change' }).click();
  await expect(template.getByLabel('Template folder (a git repository)')).toHaveValue(
    '/home/user/support-kb',
  );
  await template.getByRole('button', { name: 'Save the template' }).click();
  await expect(template.locator('.problem')).toHaveText('Not available in demo mode.');
  await template.getByRole('button', { name: 'Keep as it is' }).click();
  await expect(template).toContainText('Each session works in its own clone of');
  await dialog.locator('.action', { hasText: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('a master shows its feature, and opens a child from it', async () => {
  running = await launchDemo();
  const { page } = running;
  await page.locator('.instances button.row', { hasText: 'Checkout redesign' }).click();
  const feature = page.locator('.feature');
  await expect(feature).toContainText('Checkout redesign');
  await expect(feature).toContainText('WEB-2 is idle');
  await feature.locator('button', { hasText: 'WEB-1' }).click();
  await expect(page.locator('.detail h2')).toContainText('WEB-1');
});

test('the orchestrator is docked, out of the list, and its terminal hides', async () => {
  running = await launchDemo();
  const { page } = running;
  // A runner's screen, smaller than a development machine's: the header must leave the dock its rows.
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(1024, 768),
  );
  const dock = page.locator('.dock');
  await expect(dock).toContainText('never changes a file');
  await expect(page.locator('.instances')).not.toContainText('Orchestrator');
  await expect(page.locator('header')).not.toContainText('Start the orchestrator');
  await dock.locator('.action', { hasText: 'Hide' }).click();
  await expect(dock.locator('.xterm')).toHaveCount(0);
  await dock.locator('.action', { hasText: 'Show' }).click();
  await expect(dock.locator('.xterm-rows')).toContainText('Three projects; WEB-2 waits');
});

test('the docked orchestrator leaves the instance its terminal and its actions, on a small screen', async () => {
  running = await launchDemo();
  const { page } = running;
  // The dock is there, its session in it, even in a short window; then the window gets small.
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(1280, 680),
  );
  const dock = page.locator('.dock');
  await expect(dock.locator('.xterm-rows')).toContainText('Three projects; WEB-2 waits');
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(800, 600),
  );
  await page.locator('.instances button.row[data-key="demo-0001"]').click();
  await expect(page.locator('.terminals .xterm-rows')).toContainText('The layout test passes.');
  // Clickable: nothing lies over it.
  await page.locator('.terminals .tab-actions .action', { hasText: 'Stop the session' }).click();
  await expect(page.locator('.terminals .tab-actions')).toContainText('Stop it');
});

test('services start with the app, show their health, and their logs', async () => {
  running = await launchDemo();
  const { page } = running;
  const list = page.locator('section.services');
  // The tunnel starts with the app; the web server waits for its port, then starts.
  await expect(list.locator('[data-service="svc-tunnel"] .indicator')).toHaveClass(
    /health-healthy/,
  );
  await expect(list.locator('[data-service="svc-web"] .indicator')).toHaveClass(/health-healthy/, {
    timeout: 15_000,
  });
  await expect(list.locator('[data-service="svc-docs"] .indicator')).toHaveClass(/health-stopped/);
  await list.locator('[data-service="svc-web"]').click();
  const detail = page.locator('.service-detail');
  await expect(detail).toContainText('npm run dev');
  await expect(detail.locator('.xterm-rows')).toContainText('ready in 312 ms');
  await detail.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  await expect(list.locator('[data-service="svc-web"] .indicator')).toHaveClass(/health-stopped/);
  // A secret is shown by its name only.
  await list.locator('[data-service="svc-docs"]').click();
  await expect(detail).toContainText('API_TOKEN (secret)');
  await expect(detail).not.toContainText('demo-secret');
});

test('the services column leaves the instance its terminal and its actions, on a small screen', async () => {
  running = await launchDemo();
  const { page } = running;
  await expect(page.locator('section.services')).toContainText('Database tunnel');
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(800, 600),
  );
  await page.locator('.instances button.row[data-key="demo-0001"]').click();
  await expect(page.locator('.terminals .xterm-rows')).toContainText('The layout test passes.');
  await page.locator('.terminals .tab-actions .action', { hasText: 'Stop the session' }).click();
  await expect(page.locator('.terminals .tab-actions')).toContainText('Stop it');
  // A service's logs, beside the docked orchestrator, still have room to be read.
  await page.locator('section.services [data-service="svc-tunnel"]').click();
  const logs = page.locator('.service-detail .xterm-rows');
  await expect(logs).toContainText('Tunnel to db.example.com');
  const box = await page.locator('.service-logs').boundingBox();
  // Five lines of output at least.
  expect(box?.height ?? 0).toBeGreaterThan(90);
});

test("opens a project's launch terminals together, each typing its command in turn", async () => {
  running = await launchDemo();
  const { page } = running;
  // A small screen, as on a CI runner: the editor's buttons must still be reached.
  await running.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setSize(800, 600),
  );
  await page.locator('.instances button.row[data-key="demo-0001"]').click();
  await page.getByRole('button', { name: "Project's terminals…" }).click();
  const editor = page.getByRole('dialog', { name: 'Launch terminals of WEB' });
  await expect(editor.locator('input').first()).toHaveValue('api');
  await editor.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: "Start the project's terminals" }).click();
  const tabs = page.locator('.terminals');
  await expect(tabs).toContainText('api');
  await expect(tabs).toContainText('web');
  // The api terminal waits for port 5433, which the demo's tunnel serves, then types.
  // The tab itself, not the middle of its box, where its tools are on a small screen.
  await page.locator('.terminals').getByRole('tab', { name: 'api' }).click();
  await expect(page.locator('.terminals [data-terminal^="shell-"] .xterm-rows')).toContainText(
    'npm run api',
    {
      timeout: 10_000,
    },
  );
});
