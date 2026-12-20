// The desktop app's main process: one window, the status engine, notifications.
// Everything with a side effect happens here; the window only displays.

import { randomUUID } from 'node:crypto';
import { watch, mkdirSync, writeFileSync, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import os from 'node:os';

import {
  addEntry,
  DAY_PATTERN,
  DROP_EDGES,
  JOURNAL_ENTRY_KINDS,
  LANGUAGES,
  instancesSpec,
  tickEntry,
  layoutsSpec,
  windowsSpec,
  parseEnvironment,
  resultLine,
  DEFAULT_APPEARANCE,
  parseColourScheme,
  THEMES,
  type AlertMemory,
  type Language,
} from '@dranops/core';
import {
  FileStore,
  findAgentExecutable,
  localDay,
  resolveDataDir,
  runningDistros,
  toolEndpoint,
  loginShellEnvironment,
  withLoginEnvironment,
} from '@dranops/node';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  Notification,
  screen,
  utilityProcess,
} from 'electron';

import {
  VIEW_WINDOW_KEY,
  type InstanceTerminals,
  type InstanceView,
  type Outcome,
  type Overview,
  type WorkspaceView,
} from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { dueNotifications, notificationOptions, notificationText, seenDue } from './attention.js';
import { runCli, runCliOutput } from './cli-runner.js';
import { DEMO_CHECKS, parseSetupOutput, quotaProbeArgs } from './setup-view.js';
import { cleanDraft } from './agent-drafts.js';
import { cleanChoice, templateArgs } from './launch-choice.js';
import { CommandRuns } from './command-runs.js';

/** Lines of a terminal read for a command's output: what is beyond is reported lost. */
const CAPTURE_LINES = 5000;
import { notesToType } from './note-delivery.js';
import { screenText } from './screen-text.js';
import {
  DEMO_SCREENS,
  DEMO_SERVICE_SCREENS,
  demoCommandOutput,
  demoSource,
} from './demo-source.js';
import { appUserModelId } from './identity.js';
import { handleAll, push } from './ipc.js';
import { ptyClient, type HostPort } from './pty-client.js';
import type { HostEvent } from './pty-host.js';
import { realSource } from './real-source.js';
import {
  addSuggestedReview,
  approveWorkflowCard,
  decideStep,
  saveAsTemplate,
  saveTemplate,
  setStepMode,
  setStepModel,
  skipWorkflowStep,
} from './workflow-actions.js';
import { answerTool, type ToolCaller } from './tool-answers.js';
import { serveTools, type ToolServer } from './tool-server.js';
import { passScheduler } from './scheduler.js';
import type { Source } from './source.js';
import { captureShell, launchArgs, shellProgram, sshProgram, ZSH_STARTUP_FILES } from './shells.js';
import { draftFromView, problemViews, removeService, saveService } from './service-actions.js';
import { serviceMachine } from './service-host.js';
import { saveLaunchSet } from './launch-set-actions.js';
import { startLaunchTerminals } from './launch-terminals.js';
import { runViews } from './service-views.js';
import { ServiceRunner } from './services.js';
import { demoTerminals, type Terminals } from './terminals.js';
import { Workspace, type WorkspaceDeps } from './workspace.js';
import { DetachedWindows } from './detached-windows.js';
import { journalView } from './journal-view.js';
import { menuTemplate } from './menu.js';
import { failedOverview, longestWait, quotaProbeDue } from './views.js';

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
  void loginEnvironment().then(start);
}

/**
 * Outside Windows, an app started from the Dock or a launcher lacks the PATH
 * and the locale the user's shell sets: they are taken from the login shell
 * before anything looks for a program or opens a terminal. The demo starts
 * nothing, and is left as it is.
 */
async function loginEnvironment(): Promise<void> {
  if (process.platform === 'win32' || demo) return;
  const login = await loginShellEnvironment(process.env.SHELL ?? os.userInfo().shell ?? undefined);
  Object.assign(process.env, withLoginEnvironment(process.env, login));
}

/** Writes zsh's startup files in the profile; none when that fails, and bash's way is used. */
function writeZshStartup(): string | undefined {
  const folder = path.join(app.getPath('userData'), 'zsh');
  try {
    mkdirSync(folder, { recursive: true });
    for (const [name, text] of Object.entries(ZSH_STARTUP_FILES)) {
      writeFileSync(path.join(folder, name), text);
    }
    return folder;
  } catch {
    return undefined;
  }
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
    ? demoSource(Date.now, { firstRun: process.env.DRANOPS_DEMO_FIRST_RUN === '1' })
    : realSource({
        dataDir,
        terminal: { cli, dataDir, dataDirFromEnv: process.env.DRANOPS_DATA_DIR !== undefined },
        cli: async (args, timeoutMs) => {
          found.node ??= await findAgentExecutable('node', []);
          return runCliOutput(
            {
              node: found.node,
              cli,
              ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
            },
            args,
            timeoutMs,
          );
        },
      });

  let win: BrowserWindow | undefined;
  /** What every window of the app sees: terminals' output, the workspace, the overview. */
  const pushAll = <K extends Parameters<typeof push>[1]>(
    channel: K,
    payload: Parameters<typeof push<K>>[2],
  ): void => {
    for (const w of BrowserWindow.getAllWindows()) push(w.webContents, channel, payload);
  };
  // Set once the main window exists; the workspace's view shows what it put aside.
  let detached: DetachedWindows | undefined;
  const withDetached = (view: WorkspaceView): WorkspaceView => {
    if (!detached) return view;
    const instances: Record<string, InstanceTerminals> = {};
    for (const [key, terminals] of Object.entries(view.instances)) {
      const panes = detached.panes(key);
      instances[key] = panes.length > 0 ? { ...terminals, detached: panes } : terminals;
    }
    const views = detached.panes(VIEW_WINDOW_KEY);
    return { ...view, instances, ...(views.length > 0 ? { views } : {}) };
  };
  const scripted = demo
    ? demoTerminals((event) => {
        terminalEvent(event);
      }, demoCommandOutput)
    : undefined;
  const terminals: Terminals =
    scripted ??
    ptyClient(forkTerminalHost, (event) => {
      terminalEvent(event);
    });
  if (scripted)
    for (const [id, screen] of Object.entries({ ...DEMO_SCREENS, ...DEMO_SERVICE_SCREENS }))
      scripted.script(id, screen);

  // Found once the app is ready: Node.js runs the command line, PowerShell 7 the shells.
  const found: { node?: string | undefined; pwsh?: string | undefined } = {};
  /** zsh's startup files of Dranops' own, so its shells report their folder (outside Windows). */
  const zdotdir = process.platform === 'win32' ? undefined : writeZshStartup();
  const chosenDataDir = process.env.DRANOPS_DATA_DIR !== undefined ? dataDir : undefined;
  const timers = {
    set: (run: () => void, ms: number) => setTimeout(run, ms),
    clear: (handle: unknown) => {
      clearTimeout(handle as ReturnType<typeof setTimeout> | undefined);
    },
  };
  const layoutStore = new FileStore(dataDir);
  let demoLayouts: readonly import('@dranops/core').TerminalLayout[] = [];
  const workspaceDeps: WorkspaceDeps = {
    terminals,
    instances: async () => {
      if (demo) return undefined;
      const result = await layoutStore.load(instancesSpec);
      return result.ok ? result.value : undefined;
    },
    runningDistros: () => (demo ? Promise.resolve(undefined) : runningDistros()),
    layouts: demo
      ? {
          load: () => Promise.resolve(demoLayouts),
          save: (items) => {
            demoLayouts = items;
            return Promise.resolve();
          },
        }
      : {
          load: async () => {
            const result = await layoutStore.load(layoutsSpec);
            return result.ok ? result.value : [];
          },
          save: async (items) => {
            await layoutStore.update(layoutsSpec, () => items);
          },
        },
    programs: {
      session: (launch) => {
        // The demo shows its sessions, and starts none.
        if (demo) {
          return launch.kind === 'start'
            ? { ok: false, error: { key: 'error.demo' } }
            : { ok: true, program: { file: 'demo', args: [], cwd: os.homedir() } };
        }
        if (found.node === undefined) return { ok: false, error: { key: 'error.no-node' } };
        return {
          ok: true,
          program: {
            file: found.node,
            args: launchArgs(cli, launch),
            cwd: os.homedir(),
            ...(chosenDataDir !== undefined ? { env: { DRANOPS_DATA_DIR: chosenDataDir } } : {}),
          },
        };
      },
      shell: (environment, cwd) =>
        shellProgram(parseEnvironment(environment) ?? { kind: 'host' }, cwd, {
          platform: process.platform,
          ...(found.pwsh !== undefined ? { pwsh: found.pwsh } : {}),
          ...(process.env.SHELL !== undefined ? { shell: process.env.SHELL } : {}),
          ...(zdotdir !== undefined ? { zdotdir } : {}),
          ...(process.env.ZDOTDIR !== undefined ? { userZdotdir: process.env.ZDOTDIR } : {}),
          home: os.homedir(),
        }),
      ssh: (environment, server) =>
        sshProgram(parseEnvironment(environment) ?? { kind: 'host' }, server, {
          platform: process.platform,
          home: os.homedir(),
        }),
    },
    runCli: (args) =>
      demo
        ? Promise.resolve({ ok: false, error: { key: 'error.demo' } })
        : runCli(
            {
              node: found.node,
              cli,
              ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
            },
            args,
          ),
    screenText,
    newId: () => randomUUID(),
    timers,
    push: (view) => {
      pushAll('workspace:update', withDetached(view));
    },
    notice: (message) => {
      push(win?.webContents, 'workspace:notice', message);
    },
  };
  const workspace = new Workspace(workspaceDeps);
  let workspaceReady: Promise<void> | undefined;
  // The commands support sessions proposed, once the user runs them.
  const commandRuns = new CommandRuns({
    sshTerminal: (key, server) => workspace.sshTerminal(key, server),
    localTerminal: async (key) => {
      const terminal = await workspace.localTerminal(key);
      return terminal === undefined
        ? undefined
        : {
            terminalId: terminal.terminalId,
            opened: terminal.opened,
            shell: captureShell(terminal.environment, process.platform),
          };
    },
    write: (terminalId, data) => {
      workspace.input(terminalId, data);
    },
    screen: async (terminalId) => {
      const replay = await terminals.replay(terminalId);
      if (replay === undefined) return undefined;
      return (await screenText(replay.text, replay, CAPTURE_LINES)).split('\r\n');
    },
    newCaptureId: () => randomUUID().replace(/-/g, '').slice(0, 12),
    newSentId: () => `sent-${randomUUID().slice(0, 8)}`,
  });
  const machine = serviceMachine({
    demo,
    projects: () => source.serviceProjects(),
    host: () => ({
      platform: process.platform,
      ...(found.pwsh !== undefined ? { pwsh: found.pwsh } : {}),
      ...(process.env.SHELL !== undefined ? { shell: process.env.SHELL } : {}),
      ...(process.env.WSLENV !== undefined ? { wslenv: process.env.WSLENV } : {}),
      home: os.homedir(),
    }),
  });
  const services = new ServiceRunner({
    ...machine,
    terminals,
    services: () => source.services(),
    now: () => new Date().toISOString(),
    push: (runs) => {
      pushAll('services:update', runViews(runs));
    },
    notify: (service, reason) => {
      if (!Notification.isSupported()) return;
      const tr = t();
      const notification = new Notification(
        notificationOptions(
          {
            title: 'Dranops',
            body: tr('service.failing', {
              name: service.name,
              reason: tr(`health.${reason.code}`, reason.params),
            }),
          },
          latest?.appearance,
        ),
      );
      shown.add(notification);
      notification.on('click', showWindow);
      notification.on('close', () => shown.delete(notification));
      notification.show();
    },
    notice: (message) => {
      push(win?.webContents, 'workspace:notice', message);
    },
    timers,
  });
  const serviceContext = {
    services: () => source.services(),
    write: (apply: Parameters<Source['writeServices']>[0]) => source.writeServices(apply),
    projectIds: async () => (await source.serviceProjects()).map((p) => p.id),
    secrets: machine.secrets,
    newId: () => `svc-${randomUUID().slice(0, 8)}`,
    now: () => new Date().toISOString(),
  };
  function terminalEvent(event: HostEvent): void {
    if (services.terminalEvent(event)) {
      if (event.type === 'data') {
        pushAll('terminal:data', { id: event.id, data: event.data, seq: event.seq });
      } else {
        pushAll('terminal:exit', { id: event.id, code: event.code });
      }
      return;
    }
    workspace.terminalEvent(event);
    if (event.type === 'data') {
      pushAll('terminal:data', { id: event.id, data: event.data, seq: event.seq });
    } else {
      pushAll('terminal:exit', { id: event.id, code: event.code });
    }
  }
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
    const notification = new Notification(notificationOptions(text, latest?.appearance));
    shown.add(notification);
    notification.on('click', () => {
      focusInstance(instance.key);
    });
    notification.on('close', () => shown.delete(notification));
    notification.show();
  }

  /** The theme follows the settings, in every window: they read the system's colour scheme. */
  function applyAppearance(): void {
    const theme = latest?.appearance?.theme ?? 'system';
    if (nativeTheme.themeSource !== theme) nativeTheme.themeSource = theme;
  }

  /** When the scheduled quota probe last ran, whatever came of it. */
  let lastProbe: string | undefined;

  async function pass(): Promise<void> {
    try {
      const snapshot = await source.collect();
      latest = {
        ...snapshot,
        ...(toolsProblem !== undefined
          ? {
              notes: [
                ...snapshot.notes,
                { key: 'note.tools-unavailable', params: { reason: toolsProblem } },
              ],
            }
          : {}),
        demo,
        pseudo,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      latest = failedOverview(latest, reason, { now: new Date().toISOString(), demo, pseudo });
      pushAll('overview:update', latest);
      firstPass?.();
      return;
    }
    applyAppearance();
    pushAll('overview:update', latest);
    firstPass?.();
    if (!demo && quotaProbeDue(latest, lastProbe)) {
      lastProbe = latest.now;
      // In the background: the command line is the probe's own process.
      void (async () => {
        found.node ??= await findAgentExecutable('node', []);
        const access = {
          node: found.node,
          cli,
          ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
        };
        await runCli(access, ['usage', '--probe'], 150_000);
        scheduler.trigger();
      })();
    }
    const instances = latest.instances;
    workspaceReady ??= (async () => {
      found.node = await findAgentExecutable('node', []);
      if (process.platform === 'win32') found.pwsh = await findAgentExecutable('pwsh', []);
      await workspace.init(instances);
      // The demo opens its scripted sessions, as if the app had held them.
      if (demo)
        for (const i of instances)
          if (i.instanceId !== undefined && i.status !== 'sleeping') await workspace.resume(i.key);
    })();
    await workspaceReady;
    workspace.overview(instances);
    // A master's notes reach a child waiting in a terminal of the app.
    for (const due of notesToType({
      views: instances,
      notes: await source.notes(),
      ready: (key) => workspace.canType(key),
      language: latest.language,
    })) {
      const marked = await source.markNotesDelivered(due.ids, new Date().toISOString());
      if (marked.ok) workspace.typeLine(due.key, due.line);
    }
    // What the user sent a support session is announced at its prompt once it waits.
    const waiting = new Map(
      instances
        .filter((i) => i.instanceId !== undefined && (i.status === 'idle' || i.status === 'unread'))
        .map((i) => [i.instanceId ?? '', i.key]),
    );
    for (const due of commandRuns.due((instanceId) => {
      const key = waiting.get(instanceId);
      return key !== undefined && workspace.canType(key);
    })) {
      const key = waiting.get(due.instanceId);
      if (key === undefined) continue;
      workspace.typeLine(key, resultLine(due.sent, latest.language));
      commandRuns.delivered(due.sent.id);
    }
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

  /** A notification an agent asked for, through its tools. */
  function notifyFromAgent(message: string, caller: ToolCaller): void {
    if (!Notification.isSupported()) return;
    const instance = latest?.instances.find(
      (i) => i.instanceId !== undefined && i.instanceId === caller.instanceId,
    );
    const title = [instance?.ticketId, instance?.title].filter((x) => x !== undefined).join(' · ');
    const notification = new Notification(
      notificationOptions({ title: title || 'Dranops', body: message }, latest?.appearance),
    );
    shown.add(notification);
    notification.on('click', () => {
      if (instance) focusInstance(instance.key);
      else showWindow();
    });
    notification.on('close', () => shown.delete(notification));
    notification.show();
  }

  // The tools agents call through the bridge. The demo serves none: its data is fabricated.
  let tools: ToolServer | undefined;
  let toolsProblem: string | undefined;
  if (!demo) {
    void serveTools(toolEndpoint(dataDir), async (name, args, caller) => {
      const answer = await answerTool(name, args, caller, {
        source,
        notify: notifyFromAgent,
        newId: (prefix) => `${prefix}-${randomUUID().slice(0, 8)}`,
        now: () => new Date().toISOString(),
        readResult: (id, instanceId) => commandRuns.read(id, instanceId),
      });
      // A new card shows at once.
      // A new card, or a step's end, shows at once.
      if (/^(propose|step)_/.test(name) && answer.isError !== true) scheduler.trigger();
      return answer;
    }).then((result) => {
      if (result.ok) tools = result.server;
      else toolsProblem = result.reason;
    });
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
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        menuTemplate(process.platform, t(), {
          longestWait: () => {
            jumpToLongestWait();
          },
        }),
      ),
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
  /** A setting saved: the next pass shows it everywhere. */
  const afterSettings = (outcome: Outcome): Outcome => {
    scheduler.trigger();
    return outcome;
  };
  const workflowCtx = {
    source,
    newId: (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`,
    now: () => new Date().toISOString(),
  };
  /** A change the window shows at once. */
  const afterPass = async <T>(change: Promise<T>): Promise<T> => {
    const result = await change;
    scheduler.trigger();
    return result;
  };
  /** An instance of the last overview: the window only names those. */
  const known = (key: unknown): key is string =>
    typeof key === 'string' &&
    latest?.instances.some((i) => i.key === key && i.instanceId !== undefined) === true;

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
    'session:adopt': async (key, ticketId) => {
      const row = latest?.instances.find((i) => i.key === key);
      if (!row || row.instanceId !== undefined) return unknown();
      const outcome = await source.adoptSession(
        row.sessionId,
        typeof ticketId === 'string' ? ticketId : undefined,
      );
      scheduler.trigger();
      return outcome;
    },
    'session:focus': (key) => {
      const row = latest?.instances.find((i) => i.key === key);
      return row?.focusable === true ? source.focusSession(row.sessionId) : unknown();
    },
    'instance:longest-wait': () => jumpToLongestWait(),
    'tickets:filter': async (scope, text) => {
      if (typeof scope !== 'string' || typeof text !== 'string') return unknown();
      const outcome = await source.setTicketFilter(scope, text);
      scheduler.trigger();
      return outcome;
    },
    'tickets:sync': async (projectKey) => {
      const outcome = await source.syncTickets(
        typeof projectKey === 'string' ? projectKey : undefined,
      );
      scheduler.trigger();
      return outcome;
    },
    'agents:get': () => source.listAgents(),
    'agents:create': (raw) => {
      const draft = cleanDraft(raw);
      return draft ? source.createAgent(draft) : unknown();
    },
    'agents:edit': (raw) => {
      const draft = cleanDraft(raw);
      return draft ? source.editAgent(draft) : unknown();
    },
    'card:decide': async (id, state, outcome) => {
      // What comes over IPC is checked, whatever its type says.
      const states: readonly unknown[] = ['approved', 'rejected'];
      if (typeof id !== 'string' || !states.includes(state)) return unknown();
      // An approved change of a workflow applies before the card is decided.
      const card = (await source.cards()).find((c) => c.id === id);
      if (card?.kind === 'workflow' && state === 'approved') {
        return afterPass(approveWorkflowCard(workflowCtx, id));
      }
      const result = await source.decideCard(
        id,
        state,
        typeof outcome === 'string' ? outcome : undefined,
      );
      scheduler.trigger();
      return result;
    },
    'project:fetch': (projectKey) =>
      typeof projectKey === 'string' ? source.fetchOrigin(projectKey) : unknown(),
    'ticket:detail': (id) =>
      typeof id === 'string'
        ? source.ticketDetail(id)
        : Promise.resolve({ ok: false, error: { key: 'error.gone' } } as const),
    'terminal:attach': (id) => terminals.replay(id),
    'terminal:write': (id, data) => {
      if (typeof data !== 'string') return undefined;
      // A service's terminal takes what is typed, as a shell's does: a passphrase, a key.
      if (id.startsWith('service-')) terminals.write(id, data);
      else workspace.input(id, data);
      return undefined;
    },
    'clipboard:read': () => clipboard.readText(),
    'clipboard:write': async (text) => {
      if (typeof text === 'string') await clipboard.writeText(text);
      return undefined;
    },
    'workspace:get': async () => {
      await ready;
      await workspaceReady;
      return withDetached(workspace.view());
    },
    'instance:launch': (choice) => workspace.launch(cleanChoice(choice)),
    'launch:preview': (choice) => source.previewStart(cleanChoice(choice)),
    'services:get': () => runViews(services.states()),
    'service:start': (id) => services.start(id),
    'service:stop': (id) => {
      services.stop(id);
      return undefined;
    },
    'service:restart': (id) => services.restart(id),
    'service:save': async (draft) => {
      const saved = await saveService(
        serviceContext,
        draftFromView(draft, await source.serviceProjects()),
      );
      if (saved.ok) scheduler.trigger();
      if (!saved.ok && 'problems' in saved) {
        return { ok: false, problems: problemViews(saved.problems) };
      }
      return saved;
    },
    'project:terminals': async (projectKey, list) => {
      const saved = await saveLaunchSet(
        {
          projects: () => source.serviceProjects(),
          write: (apply) => source.writeLaunchSets(apply),
          now: () => new Date().toISOString(),
        },
        projectKey,
        list,
      );
      if (saved.ok) scheduler.trigger();
      return saved;
    },
    'instance:launch-terminals': async (key) => {
      if (!known(key)) return unknown();
      const instance = latest?.instances.find((i) => i.key === key);
      const project = latest?.projects.find((p) => p.key === instance?.projectKey);
      if (project?.terminals === undefined) return { ok: false, error: { key: 'launch-set.none' } };
      return startLaunchTerminals(project.terminals, {
        open: (name) => workspace.openShell(key, name),
        write: (id, data) => {
          terminals.write(id, data);
        },
        output: async (id) => (await terminals.replay(id))?.text ?? '',
        probe: machine.probe,
        timers,
        now: () => new Date().toISOString(),
        notice: (message) => {
          push(win?.webContents, 'workspace:notice', message);
        },
      });
    },
    'service:remove': async (id) => {
      services.stop(id);
      const removed = await removeService(serviceContext, id);
      if (removed.ok) scheduler.trigger();
      return removed;
    },
    'instance:resume': (key) => (known(key) ? workspace.resume(key) : unknown()),
    'workflow:run': (key) => (known(key) ? workspace.runStep(key) : unknown()),
    'workflow:gate': async (key, stepId, decision, comment) => {
      if (!known(key) || typeof stepId !== 'string') return unknown();
      // What comes over IPC is checked, whatever its type says.
      const decisions: readonly unknown[] = ['approve', 'rework'];
      if (!decisions.includes(decision)) return unknown();
      const decided = await decideStep(
        workflowCtx,
        key,
        stepId,
        decision,
        typeof comment === 'string' ? comment : undefined,
      );
      scheduler.trigger();
      if (!decided.ok) return decided;
      return decided.runNext ? workspace.runStep(key) : { ok: true };
    },
    'workflow:mode': (key, stepId, mode) =>
      known(key) && typeof stepId === 'string' && typeof mode === 'string'
        ? afterPass(setStepMode(workflowCtx, key, stepId, mode))
        : unknown(),
    'workflow:model': (key, stepId, model) =>
      known(key) && typeof stepId === 'string' && typeof model === 'string'
        ? afterPass(setStepModel(workflowCtx, key, stepId, model))
        : unknown(),
    'workflow:skip': (key, stepId) =>
      known(key) && typeof stepId === 'string'
        ? afterPass(skipWorkflowStep(workflowCtx, key, stepId))
        : unknown(),
    'workflow:add-review': (key, review) =>
      known(key) && typeof review === 'string'
        ? afterPass(addSuggestedReview(workflowCtx, key, review, language()))
        : unknown(),
    'workflow:save-template': (key, name) =>
      known(key) && typeof name === 'string'
        ? afterPass(saveAsTemplate(workflowCtx, key, name))
        : unknown(),
    'templates:save': (draft) =>
      typeof (draft as unknown) === 'object' && (draft as unknown) !== null
        ? afterPass(saveTemplate(workflowCtx, draft))
        : Promise.resolve({ ok: false, error: { key: 'error.gone' } } as const),
    'instance:stop-session': (key) => {
      workspace.stopSession(key);
      return undefined;
    },
    'instance:lifecycle': async (key, action, force) => {
      if (!known(key) || !['sleep', 'archive', 'forget'].includes(action)) return unknown();
      const outcome = await workspace.lifecycle(key, action, force === true);
      scheduler.trigger();
      return outcome;
    },
    'shell:open': (key) => (known(key) ? workspace.openShell(key) : unknown()),
    'shell:open-ssh': (key, server) =>
      known(key) && typeof server === 'string' ? workspace.openSsh(key, server) : unknown(),
    'shell:close': (key, shellId) => {
      workspace.closeShell(key, shellId);
      return undefined;
    },
    'command:run': async (cardId) => {
      if (typeof cardId !== 'string') return unknown();
      const card = (await source.cards()).find((c) => c.id === cardId);
      const view = latest?.instances.find(
        (i) => i.instanceId !== undefined && i.instanceId === card?.instanceId,
      );
      if (!card || !view) return unknown();
      const ran = await commandRuns.run(card, view.key);
      if (!ran.ok) return ran;
      const server = typeof card.proposal.server === 'string' ? card.proposal.server : '';
      const decided = await source.decideCard(
        card.id,
        'approved',
        `Typed in the SSH terminal of ${server}.`,
      );
      scheduler.trigger();
      return decided;
    },
    'command:send': async (cardId, filtered) => {
      if (typeof cardId !== 'string') return { ok: false, error: { key: 'error.gone' } };
      // Anything but an explicit false keeps the filter on.
      const sent = await commandRuns.send(cardId, (filtered as unknown) !== false);
      scheduler.trigger();
      return sent;
    },
    'command:send-text': (key, server, text, filtered) => {
      const view = latest?.instances.find((i) => i.key === key);
      if (
        view?.instanceId === undefined ||
        view.support === undefined ||
        (server !== undefined && !view.support.servers.includes(server)) ||
        typeof text !== 'string'
      ) {
        return { ok: false, error: { key: 'error.gone' } };
      }
      const sent = commandRuns.sendText(
        view.instanceId,
        server,
        text,
        (filtered as unknown) !== false,
      );
      scheduler.trigger();
      return sent;
    },
    'command:runs': (key) => {
      const view = latest?.instances.find((i) => i.key === key);
      return view?.instanceId === undefined ? [] : commandRuns.views(view.instanceId);
    },
    'layout:show': (key, tab) => {
      workspace.show(key, tab);
      return undefined;
    },
    // What the window sends is checked: it is not trusted.
    'layout:place': (key, pane, target, edge) => {
      if (typeof key !== 'string' || typeof pane !== 'string' || typeof target !== 'string') {
        return undefined;
      }
      if (!(DROP_EDGES as readonly string[]).includes(edge)) return undefined;
      workspace.place(key, pane, target, edge);
      return undefined;
    },
    'window:detach': (key, pane) => {
      if (typeof key === 'string' && typeof pane === 'string') detached?.detach(key, pane);
      return undefined;
    },
    'window:bring-back': (key, pane) => {
      if (typeof key === 'string' && typeof pane === 'string') detached?.bringBack(key, pane);
      return undefined;
    },
    'window:show-instance': (key) => {
      if (typeof key === 'string') focusInstance(key);
      return undefined;
    },
    'layout:unplace': (key, pane) => {
      if (typeof key === 'string' && typeof pane === 'string') workspace.unplace(key, pane);
      return undefined;
    },
    'layout:resize': (key, path, index, delta) => {
      const steps: unknown = path;
      if (
        typeof key !== 'string' ||
        !Array.isArray(steps) ||
        !steps.every((n) => Number.isInteger(n) && (n as number) >= 0) ||
        !Number.isInteger(index) ||
        !Number.isFinite(delta)
      ) {
        return undefined;
      }
      workspace.resize(key, steps as number[], index, delta);
      return undefined;
    },
    'launch:dismiss': (instanceId) => {
      workspace.dismissLaunch(instanceId);
      return undefined;
    },
    'terminal:resize': (id, cols, rows) => {
      if (Number.isFinite(cols) && Number.isFinite(rows)) terminals.resize(id, cols, rows);
      return undefined;
    },
    'settings:support-template': async (template) => {
      if (demo) return { ok: false, error: { key: 'error.demo' } };
      const args = templateArgs(template);
      if (args === undefined) return unknown();
      const outcome = await runCli(
        {
          node: found.node,
          cli,
          ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
        },
        args,
      );
      scheduler.trigger();
      return outcome;
    },
    'journal:get': async (day) => {
      const today = localDay(new Date().toISOString());
      const wanted = typeof day === 'string' && DAY_PATTERN.test(day) ? day : today;
      const instances = latest?.instances ?? [];
      const needsYou = instances.flatMap((v) =>
        v.instanceId !== undefined && (v.status.startsWith('needs-you') || v.status === 'blocked')
          ? [v.instanceId]
          : [],
      );
      return journalView(await source.journal(wanted, today, needsYou), instances, today);
    },
    'journal:add': (kind, text, day) => {
      // What the window sends is checked: it is not trusted.
      if (!(JOURNAL_ENTRY_KINDS as readonly string[]).includes(kind)) return unknown();
      if (typeof text !== 'string' || typeof day !== 'string') return unknown();
      const entry = { id: randomUUID(), day, kind, text, createdAt: new Date().toISOString() };
      return source.writeJournal((entries) => addEntry(entries, entry));
    },
    'journal:tick': (id) => {
      if (typeof id !== 'string') return unknown();
      return source.writeJournal((entries) => tickEntry(entries, id, new Date().toISOString()));
    },
    'quotas:probe': async () => {
      if (demo) return { ok: false, error: { key: 'error.demo' } };
      // The command line is the disposable process the probe runs in.
      const outcome = await runCli(
        {
          node: found.node,
          cli,
          ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
        },
        ['usage', '--probe'],
        150_000,
      );
      scheduler.trigger();
      return outcome;
    },
    'setup:check': async () => {
      if (demo) return { ok: true, checks: [...DEMO_CHECKS] };
      const result = await runCliOutput(
        {
          node: found.node,
          cli,
          ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
        },
        ['doctor', '--json'],
      );
      return result.ok ? parseSetupOutput(result.out) : { ok: false, error: result.error };
    },
    'settings:appearance': async (appearance) => {
      // Only what the window may set, checked as the settings file would be.
      const given: unknown = appearance;
      if (typeof given !== 'object' || given === null) return unknown();
      if (!THEMES.includes(appearance.theme)) return unknown();
      const scheme =
        appearance.scheme !== undefined
          ? parseColourScheme(JSON.stringify(appearance.scheme))
          : undefined;
      if (scheme !== undefined && !scheme.ok) return unknown();
      return afterSettings(
        await source.setAppearance({
          theme: appearance.theme,
          ...(scheme?.ok ? { scheme: scheme.value } : {}),
          ...(typeof appearance.sound === 'boolean' ? { sound: appearance.sound } : {}),
        }),
      );
    },
    'settings:import-scheme': async () => {
      const chosen = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      const file = chosen.filePaths[0];
      if (chosen.canceled || file === undefined) return { ok: true };
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (error) {
        return { ok: false, error: { key: 'error.scheme', params: { reason: String(error) } } };
      }
      const scheme = parseColourScheme(text);
      if (!scheme.ok)
        return { ok: false, error: { key: 'error.scheme', params: { reason: scheme.error } } };
      const appearance = latest?.appearance ?? DEFAULT_APPEARANCE;
      return afterSettings(await source.setAppearance({ ...appearance, scheme: scheme.value }));
    },
    'settings:welcome-dismissed': async () => afterSettings(await source.dismissWelcome()),
    'settings:quota-probe': async (minutes) => {
      if (demo) return { ok: false, error: { key: 'error.demo' } };
      const args = quotaProbeArgs(minutes);
      if (args === undefined) return unknown();
      return afterSettings(
        await runCli(
          {
            node: found.node,
            cli,
            ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
          },
          args,
        ),
      );
    },
    'project:add': async () => {
      if (demo) return { ok: false, error: { key: 'error.demo' } };
      const chosen = await dialog.showOpenDialog({ properties: ['openDirectory'] });
      const folder = chosen.filePaths[0];
      if (chosen.canceled || folder === undefined) return { ok: true };
      return afterSettings(
        await runCli(
          {
            node: found.node,
            cli,
            ...(chosenDataDir !== undefined ? { dataDir: chosenDataDir } : {}),
          },
          ['project', 'add', folder],
        ),
      );
    },
    'settings:language': async (next) => {
      if (!LANGUAGES.includes(next)) return unknown();
      const outcome = await source.setLanguage(next);
      if (outcome.ok && latest) {
        latest = { ...latest, language: next };
        buildMenu();
        pushAll('overview:update', latest);
      }
      scheduler.trigger();
      return outcome;
    },
  });

  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => {
    app.quit();
  });
  // Shell output is kept now and then, and once more on the way out.
  const tails = setInterval(() => {
    void workspace.saveTails();
  }, 30_000);
  let leaving = false;
  app.on('before-quit', (event) => {
    if (leaving) return;
    event.preventDefault();
    leaving = true;
    // The windows still open are kept for the next start, not brought back.
    const places = detached?.leave() ?? Promise.resolve();
    clearInterval(tails);
    scheduler.stop();
    services.stopChecks();
    for (const run of services.states()) services.stop(run.id);
    void workspace
      .saveTails()
      .then(() => workspace.flush())
      .catch(() => undefined)
      .then(() => places)
      .finally(() => {
        terminals.shutdown();
        void tools?.close();
        for (const watcher of watchers) watcher.close();
        app.quit();
      });
  });

  const webPreferences = {
    preload: path.join(here, '..', 'preload', 'preload.cjs'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  };
  const page = path.join(here, '..', 'renderer', 'index.html');
  /** Every window shows Dranops' own page only. */
  const ownPageOnly = (w: BrowserWindow) => {
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });
  };
  const handle = (w: BrowserWindow) => ({
    bounds: () => w.getBounds(),
    setBounds: (bounds: Electron.Rectangle) => {
      w.setBounds(bounds);
    },
    focus: () => {
      if (w.isMinimized()) w.restore();
      w.focus();
    },
    close: () => {
      if (!w.isDestroyed()) w.close();
    },
  });
  let windowLayouts: import('@dranops/core').ScreenLayout[] = [];

  void app.whenReady().then(() => {
    win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 900,
      minHeight: 560,
      show: false,
      title: 'Dranops',
      webPreferences,
    });
    ownPageOnly(win);
    const main = win;
    detached = new DetachedWindows({
      open: (target, bounds, events) => {
        const w = new BrowserWindow({
          ...(bounds ?? { width: 900, height: 600 }),
          minWidth: 360,
          minHeight: 200,
          title: 'Dranops',
          webPreferences,
        });
        ownPageOnly(w);
        w.on('moved', () => {
          events.moved();
        });
        w.on('resized', () => {
          events.moved();
        });
        w.on('closed', () => {
          events.closed();
        });
        void w.loadFile(page, { query: { detached: target.key, pane: target.pane } });
        return handle(w);
      },
      screens: () => screen.getAllDisplays().map((d) => d.workArea),
      displays: () => screen.getAllDisplays().map((d) => d.bounds),
      main: () => (main.isDestroyed() ? undefined : handle(main)),
      read: async () => {
        if (demo) return windowLayouts;
        const result = await layoutStore.load(windowsSpec);
        return result.ok ? result.value : [];
      },
      write: (layouts) => {
        windowLayouts = layouts;
        if (demo) return undefined;
        return layoutStore
          .update(windowsSpec, () => layouts)
          .then(() => undefined)
          .catch(() => undefined);
      },
      changed: () => {
        pushAll('workspace:update', withDetached(workspace.view()));
      },
    });
    main.on('moved', () => detached?.moved());
    main.on('resized', () => detached?.moved());
    // Closing the main window quits, its detached terminals with it: they come back next time.
    main.on('close', () => {
      if (!leaving) app.quit();
    });
    const screensChanged = () => detached?.screensChanged();
    screen.on('display-added', screensChanged);
    screen.on('display-removed', screensChanged);
    screen.on('display-metrics-changed', screensChanged);
    // The detached terminals of last time, once the workspace knows the instances.
    void ready
      .then(() => workspaceReady)
      .then(() =>
        detached?.start((key) => key === VIEW_WINDOW_KEY || key in workspace.view().instances),
      );
    win.on('focus', () => {
      scheduler.trigger();
    });
    win.once('ready-to-show', () => win?.show());
    void win.loadFile(page);
    buildMenu();
    watchFolders();
    scheduler.start();
    void ready.then(buildMenu);
    // The services that start with the app, once PowerShell is found.
    void ready
      .then(() => workspaceReady)
      .then(() => services.startAll())
      .then(() => {
        services.startChecks();
      });
  });
}
