// The desktop app's main process: one window, the status engine, notifications.
// Everything with a side effect happens here; the window only displays.

import { watch, mkdirSync, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { LANGUAGES, type AlertMemory, type Language } from '@dranops/core';
import { resolveDataDir } from '@dranops/node';
import { app, BrowserWindow, Menu, Notification, utilityProcess } from 'electron';

import type { InstanceView, Outcome, Overview } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { dueNotifications, notificationText, seenDue } from './attention.js';
import { demoSource } from './demo-source.js';
import { appUserModelId } from './identity.js';
import { handleAll, push } from './ipc.js';
import { ptyClient, type HostPort } from './pty-client.js';
import type { HostEvent } from './pty-host.js';
import { realSource } from './real-source.js';
import { passScheduler } from './scheduler.js';
import type { Source } from './source.js';
import { demoTerminals, type Terminals } from './terminals.js';
import { failedOverview, longestWait } from './views.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const demo = process.argv.includes('--demo') || process.env.DRANOPS_DEMO === '1';
const pseudo = process.env.DRANOPS_PSEUDO_TEXT === '1';

// Without the right id, Windows drops the notifications without a word.
app.setAppUserModelId(appUserModelId(app.isPackaged, process.execPath));
// Tests run with a profile of their own, so they never meet a running app.
const profile = process.env.DRANOPS_USER_DATA;
if (profile !== undefined && profile !== '') app.setPath('userData', profile);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

/** The utility process that runs the pseudo-terminals. */
function forkTerminalHost(): HostPort {
  const child = utilityProcess.fork(path.join(here, '..', 'pty', 'pty-process.js'), [], {
    serviceName: 'Dranops terminals',
  });
  return {
    post: (request) => {
      child.postMessage(request);
    },
    onMessage: (listener) => {
      child.on('message', listener);
    },
    onExit: (listener) => {
      child.on('exit', () => {
        listener();
      });
    },
    kill: () => {
      child.kill();
    },
  };
}

function start(): void {
  const dataDir = resolveDataDir();
  // The command line run in terminals lives outside the app archive.
  const cli = path
    .join(here, '..', 'cli', 'bin.mjs')
    .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const source: Source = demo
    ? demoSource()
    : realSource({
        dataDir,
        terminal: { cli, dataDir, dataDirFromEnv: process.env.DRANOPS_DATA_DIR !== undefined },
      });

  let win: BrowserWindow | undefined;
  const terminalEvent = (event: HostEvent): void => {
    if (event.type === 'data') {
      push(win?.webContents, 'terminal:data', { id: event.id, data: event.data, seq: event.seq });
    } else {
      push(win?.webContents, 'terminal:exit', { id: event.id, code: event.code });
    }
  };
  const terminals: Terminals = demo
    ? demoTerminals(terminalEvent)
    : ptyClient(forkTerminalHost, terminalEvent);
  let latest: Overview | undefined;
  let memory: AlertMemory | undefined;
  let displayed: string | undefined;
  const lastSeenWrites = new Map<string, number>();
  // Kept alive until closed: a collected notification loses its click handler.
  const shown = new Set<Notification>();
  let firstPass: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => {
    firstPass = resolve;
  });

  const language = (): Language => latest?.language ?? 'en';
  const t = () => translator(language(), pseudo);

  function showWindow(): void {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function focusInstance(key: string): void {
    showWindow();
    push(win?.webContents, 'instance:focus', key);
  }

  function notify(instance: InstanceView): void {
    if (!Notification.isSupported()) return;
    const text = notificationText(instance, t());
    const notification = new Notification({ title: text.title, body: text.body });
    shown.add(notification);
    notification.on('click', () => {
      focusInstance(instance.key);
    });
    notification.on('close', () => shown.delete(notification));
    notification.show();
  }

  async function pass(): Promise<void> {
    try {
      const snapshot = await source.collect();
      latest = { ...snapshot, demo, pseudo };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      latest = failedOverview(latest, reason, { now: new Date().toISOString(), demo, pseudo });
      push(win?.webContents, 'overview:update', latest);
      firstPass?.();
      return;
    }
    push(win?.webContents, 'overview:update', latest);
    firstPass?.();
    const attention = {
      focused: win?.isFocused() === true,
      ...(displayed !== undefined ? { displayed } : {}),
    };
    const due = dueNotifications(memory, latest.instances, latest.now, attention);
    memory = due.memory;
    for (const instance of due.notify) notify(instance);
    const seen = seenDue(latest.instances, attention, lastSeenWrites, Date.now());
    if (seen !== undefined) {
      lastSeenWrites.set(seen, Date.now());
      await source.markSeen([seen]);
      scheduler.trigger();
    }
  }

  const scheduler = passScheduler(pass, {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout> | undefined);
    },
  });

  function jumpToLongestWait(): string | undefined {
    const found = latest ? longestWait(latest.instances) : undefined;
    if (found) focusInstance(found.key);
    return found?.key;
  }

  function buildMenu(): void {
    const tr = t();
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: tr('menu.view'),
          submenu: [
            {
              label: tr('menu.longest-wait'),
              accelerator: 'CmdOrCtrl+Shift+J',
              click: () => {
                jumpToLongestWait();
              },
            },
            { label: tr('menu.reload'), role: 'reload' },
            { type: 'separator' },
            { label: tr('menu.quit'), role: 'quit' },
          ],
        },
      ]),
    );
  }

  const watchers: FSWatcher[] = [];
  function watchFolders(): void {
    for (const folder of source.watched) {
      try {
        mkdirSync(folder, { recursive: true });
        const watcher = watch(folder, () => {
          scheduler.trigger();
        });
        // A watch that fails is only a hint lost: the 2 s pass still runs.
        watcher.on('error', () => undefined);
        watchers.push(watcher);
      } catch {
        // Same: the regular pass is the source of truth.
      }
    }
  }

  const unknown = (): Outcome => ({ ok: false, error: { key: 'error.gone' } });

  handleAll({
    'overview:get': async () => {
      await ready;
      if (!latest) throw new Error('no overview');
      return latest;
    },
    'instance:show': (key) => {
      displayed = typeof key === 'string' ? key : undefined;
      scheduler.trigger();
      return undefined;
    },
    'instance:open-terminal': (key) => {
      const instance = latest?.instances.find((i) => i.key === key);
      return instance ? source.openTerminal(instance) : unknown();
    },
    'ticket:start-terminal': (ticketId) => {
      const known = latest?.tickets.some((ticket) => ticket.id === ticketId) === true;
      return known ? source.startTicket(ticketId) : unknown();
    },
    'instance:longest-wait': () => jumpToLongestWait(),
    'terminal:attach': (id) => terminals.replay(id),
    'terminal:write': (id, data) => {
      if (typeof data === 'string') terminals.write(id, data);
      return undefined;
    },
    'terminal:resize': (id, cols, rows) => {
      if (Number.isFinite(cols) && Number.isFinite(rows)) terminals.resize(id, cols, rows);
      return undefined;
    },
    'settings:language': async (next) => {
      if (!LANGUAGES.includes(next)) return unknown();
      const outcome = await source.setLanguage(next);
      if (outcome.ok && latest) {
        latest = { ...latest, language: next };
        buildMenu();
        push(win?.webContents, 'overview:update', latest);
      }
      scheduler.trigger();
      return outcome;
    },
  });

  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => {
    app.quit();
  });
  app.on('before-quit', () => {
    scheduler.stop();
    terminals.shutdown();
    for (const watcher of watchers) watcher.close();
  });

  void app.whenReady().then(() => {
    win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 900,
      minHeight: 560,
      show: false,
      title: 'Dranops',
      webPreferences: {
        preload: path.join(here, '..', 'preload', 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    // The window shows Dranops' own page only.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });
    win.on('focus', () => {
      scheduler.trigger();
    });
    win.once('ready-to-show', () => win?.show());
    void win.loadFile(path.join(here, '..', 'renderer', 'index.html'));
    buildMenu();
    watchFolders();
    scheduler.start();
    void ready.then(buildMenu);
  });
}
