// The window: receives the overview from the main process and keeps only what
// the user chose (project filter, selected instance) as its own state.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_APPEARANCE, LANGUAGES, type Language } from '@dranops/core';

import type {
  AgentDraft,
  DesktopApi,
  JournalView,
  LaunchChoice,
  MaskedView,
  Message,
  Outcome,
  Overview,
  RunView,
  ServiceDraftView,
  ServiceProblemView,
  ServiceRunView,
  TicketDetail,
  WorkspaceView,
} from '../shared/contract.js';
import { VIEW_WINDOW_KEY } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { TerminalViews } from './terminal-views.js';
import { TicketDetailView, TicketPanel } from './tickets.js';
import { Data, InstanceDetail, InstanceList, MessageText, Quotas } from './views.js';
import { AgentsDialog, withAgentsView, type AgentsWindow } from './agents.js';
import { cardChoice, cardDraft, cardServer, cardService, CardsStrip } from './cards.js';
import { DispatchCard } from './dispatch.js';
import { FeaturePanel, MasterDialog } from './master.js';
import { instanceLabel } from '../shared/format.js';
import { JournalDialog } from './journal.js';
import { noteLabel, PaletteDialog, type PaletteItem } from './palette.js';
import {
  SETTINGS_SECTIONS,
  SettingsDialog,
  WelcomeDialog,
  type SettingsSection,
  type SetupResult,
} from './settings.js';
import { MaskedList, SupportDialog, SupportPanel, SupportRuns, supportSides } from './support.js';
import { dockState, notDocked, OrchestratorButton, OrchestratorDock } from './dock.js';
import { TemplateEditor, WorkflowPanel, type WorkflowActions } from './workflow.js';
import {
  ForceConfirm,
  LaunchList,
  LaunchPanel,
  TerminalsPanel,
  type ForceQuestion,
  type TerminalActions,
} from './workspace-pane.js';
import { staleTerminals } from './workspace-state.js';
import {
  ServiceDetail,
  ServiceEditor,
  ServiceList,
  type ServiceActions,
  type ServiceForm,
} from './services.js';
import { TerminalPane } from './terminal-pane.js';
import { LaunchSetEditor } from './launch-set.js';
import { appShortcut } from './terminal-input.js';

/** macOS takes its shortcuts with Cmd; everything else with Ctrl. */
const PLATFORM = navigator.userAgent.includes('Mac') ? 'darwin' : 'other';

const DONE = {
  sleep: 'action.done-sleep',
  archive: 'action.done-archive',
  forget: 'action.done-forget',
} as const;

export function App({ api }: { readonly api: DesktopApi }) {
  const [overview, setOverview] = useState<Overview | undefined>();
  const [project, setProject] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();
  /** A session just adopted: its row comes back under the new instance's key. */
  const [adopting, setAdopting] = useState<string | undefined>();
  const [notice, setNotice] = useState<Message | undefined>();
  const [probing, setProbing] = useState(false);
  /** What the filter masked in the selection last sent, shown with its notice. */
  const [selectionMasked, setSelectionMasked] = useState<readonly MaskedView[]>([]);
  /** An archive or forget refused for uncommitted work, waiting for the user's choice. */
  const [force, setForce] = useState<ForceQuestion | undefined>();
  const [showSleeping, setShowSleeping] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceView>({ instances: {}, launches: [] });
  const [launching, setLaunching] = useState<LaunchChoice | undefined>();
  const [editingTemplates, setEditingTemplates] = useState(false);
  const [newMaster, setNewMaster] = useState(false);
  const [newSupport, setNewSupport] = useState(false);
  /** Open with the journal of that day, read once it comes; closed when undefined. */
  const [journal, setJournal] = useState<{ view?: JournalView } | undefined>();
  const [palette, setPalette] = useState(false);
  /** The settings' section shown; closed when undefined. */
  const [settings, setSettings] = useState<SettingsSection | undefined>();
  const [setup, setSetup] = useState<SetupResult>();
  /** Set once the user answered the welcome, for this run. */
  const [welcomeDone, setWelcomeDone] = useState(false);
  const checkSetup = useCallback(() => {
    setSetup(undefined);
    void api.invoke('setup:check').then((result) => {
      setSetup(result.ok ? { checks: result.checks } : { error: result.error });
    });
  }, [api]);
  const openSettings = useCallback(
    (section: SettingsSection) => {
      setSettings(section);
      checkSetup();
    },
    [checkSetup],
  );
  // Ctrl+K (Cmd+K on macOS) opens the palette from anywhere, a terminal included;
  // Ctrl+, (Cmd+,) the settings.
  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      const shortcut = appShortcut(
        {
          key: event.key,
          ctrl: event.ctrlKey,
          shift: event.shiftKey,
          alt: event.altKey,
          meta: event.metaKey,
        },
        PLATFORM,
      );
      if (shortcut === 'palette') {
        event.preventDefault();
        event.stopPropagation();
        setPalette(true);
      } else if (shortcut === 'settings') {
        event.preventDefault();
        event.stopPropagation();
        openSettings('setup');
      }
    };
    window.addEventListener('keydown', open, true);
    return () => {
      window.removeEventListener('keydown', open, true);
    };
  }, [openSettings]);
  const [dockOpen, setDockOpen] = useState(true);
  /** The agents window: closed, reading, or showing what was read. */
  const [agents, setAgents] = useState<AgentsWindow | undefined>();
  /** The agent's proposal being reviewed: approved once its form succeeds. */
  const [reviewing, setReviewing] = useState<string | undefined>();
  const decide = useCallback(
    (id: string, state: 'approved' | 'rejected', outcome?: string) => {
      void api.invoke('card:decide', id, state, outcome).then((result) => {
        if (!result.ok) setNotice(result.error);
        // Approving through a form says what the form did; a rejection says itself.
        else if (state === 'rejected') setNotice({ key: 'cards.rejected' });
      });
    },
    [api],
  );
  const readAgents = useCallback(() => {
    void api.invoke('agents:get').then((result) => {
      if (result.ok) setAgents((before) => withAgentsView(before, result.view));
      else {
        setAgents(undefined);
        setNotice(result.error);
      }
    });
  }, [api]);
  const saveAgent = useCallback(
    async (mode: 'create' | 'edit', draft: AgentDraft) => {
      const outcome = await api.invoke(mode === 'create' ? 'agents:create' : 'agents:edit', draft);
      if (!outcome.ok) {
        setNotice(outcome.error);
        return false;
      }
      setNotice({ key: 'agents.saved', params: { name: draft.name } });
      if (reviewing !== undefined && mode === 'create') {
        decide(reviewing, 'approved', `Created the agent ${draft.name}.`);
        setReviewing(undefined);
      }
      readAgents();
      return true;
    },
    [api, readAgents, reviewing, decide],
  );
  /** The launch terminals editor of a project, with what was wrong at the last save. */
  const [editingLaunch, setEditingLaunch] = useState<
    | {
        projectKey: string;
        problems: readonly { index: number; message: Message }[];
        error?: Message;
      }
    | undefined
  >();
  /** Where each service stands, pushed by the main process. */
  const [runs, setRuns] = useState<readonly ServiceRunView[]>([]);
  /** The service shown in the detail pane, in place of an instance or a ticket. */
  const [serviceId, setServiceId] = useState<string | undefined>();
  /** The service editor: a new service, or the one with this id. */
  const [editingService, setEditingService] = useState<
    | {
        id?: string;
        problems: readonly ServiceProblemView[];
        error?: Message;
        /** An agent's proposal: its card, approved once the service is saved. */
        card?: { id: string; form: ServiceForm };
      }
    | undefined
  >();
  useEffect(() => {
    let live = true;
    void api.invoke('services:get').then((first) => {
      if (live) setRuns(first);
    });
    const stop = api.on('services:update', setRuns);
    return () => {
      live = false;
      stop();
    };
  }, [api]);
  /** The ticket shown in the detail pane, in place of an instance. */
  const [ticketId, setTicketId] = useState<string | undefined>();
  const [ticketDetail, setTicketDetail] = useState<
    { id: string; detail?: TicketDetail; error?: Message } | undefined
  >();
  const views = useMemo(() => new TerminalViews(api), [api]);
  const shownWorkspace = useRef<WorkspaceView | undefined>(undefined);
  const scheme = overview?.appearance?.scheme;
  useEffect(() => {
    views.setScheme(scheme);
  }, [views, scheme]);
  // The welcome comes until the user asks it not to; it shows the setup check.
  const welcomeDue = overview !== undefined && overview.welcomeDismissed !== true && !welcomeDone;
  const welcomeChecked = useRef(false);
  useEffect(() => {
    if (!welcomeDue || welcomeChecked.current) return;
    welcomeChecked.current = true;
    void api.invoke('setup:check').then((result) => {
      setSetup(result.ok ? { checks: result.checks } : { error: result.error });
    });
  }, [api, welcomeDue]);

  useEffect(() => {
    let live = true;
    const apply = (next: WorkspaceView) => {
      // A terminal closed, or started again under its id, starts on a clean screen.
      for (const id of staleTerminals(shownWorkspace.current, next)) views.dispose(id);
      shownWorkspace.current = next;
      setWorkspace(next);
    };
    void api.invoke('workspace:get').then((first) => {
      if (live && shownWorkspace.current === undefined) apply(first);
    });
    const stopUpdates = api.on('workspace:update', apply);
    const stopNotices = api.on('workspace:notice', setNotice);
    return () => {
      live = false;
      stopUpdates();
      stopNotices();
    };
  }, [api, views]);

  useEffect(() => {
    let live = true;
    void api.invoke('overview:get').then((first) => {
      if (live) setOverview((current) => current ?? first);
    });
    const stopUpdates = api.on('overview:update', setOverview);
    const stopFocus = api.on('instance:focus', (key) => {
      setProject(undefined);
      setTicketId(undefined);
      setSelected(key);
    });
    return () => {
      live = false;
      stopUpdates();
      stopFocus();
    };
  }, [api]);

  // A ticket's branches are read when it is shown (git runs for it), not at every pass.
  useEffect(() => {
    if (ticketId === undefined) return undefined;
    let live = true;
    void api.invoke('ticket:detail', ticketId).then((result) => {
      if (!live) return;
      setTicketDetail(
        result.ok ? { id: ticketId, detail: result.detail } : { id: ticketId, error: result.error },
      );
    });
    return () => {
      live = false;
    };
  }, [api, ticketId]);

  // The main process needs to know what is on screen: for "seen" and notifications.
  useEffect(() => {
    void api.invoke('instance:show', selected);
  }, [api, selected]);

  // The commands run from the shown support session, read again after each pass.
  const [commandRuns, setCommandRuns] = useState<{
    readonly key?: string;
    readonly runs: readonly RunView[];
  }>({ runs: [] });
  const supportKey = overview?.instances.find(
    (i) => i.key === selected && i.role === 'support',
  )?.key;
  const passed = overview?.now;
  const readRuns = useCallback(
    (key: string) => {
      void api.invoke('command:runs', key).then((runs) => {
        setCommandRuns({ key, runs });
      });
    },
    [api],
  );
  useEffect(() => {
    if (supportKey !== undefined) readRuns(supportKey);
  }, [readRuns, supportKey, passed]);

  // A notice goes away by itself: it floats over the terminals.
  useEffect(() => {
    if (notice === undefined) return undefined;
    const timer = setTimeout(() => {
      setNotice(undefined);
    }, 10_000);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  const report = useCallback((outcome: Outcome, done: Message | undefined) => {
    setNotice(outcome.ok ? done : outcome.error);
  }, []);
  /** The support sessions whose secret filter the user turned off: on by default, in memory only. */
  const [unfiltered, setUnfiltered] = useState<ReadonlySet<string>>(new Set());
  /** The commands run from the shown support session's cards. */

  const act = useMemo<TerminalActions>(
    () => ({
      resume: (key) => {
        void api.invoke('instance:resume', key).then((outcome) => {
          report(outcome, undefined);
        });
      },
      focus: (key) => {
        void api.invoke('session:focus', key).then((outcome) => {
          report(outcome, { key: 'detail.focused' });
        });
      },
      stopSession: (key) => {
        void api.invoke('instance:stop-session', key);
      },
      lifecycle: (key, action, forced) => {
        void api.invoke('instance:lifecycle', key, action, forced === true).then((outcome) => {
          if (!outcome.ok && outcome.force === true && action !== 'sleep') {
            setForce({ key, action, changes: String(outcome.error.params?.changes ?? '') });
            return;
          }
          report(outcome, { key: DONE[action] });
        });
      },
      openShell: (key) => {
        void api.invoke('shell:open', key).then((outcome) => {
          report(outcome, undefined);
        });
      },
      launchTerminals: (key) => {
        void api.invoke('instance:launch-terminals', key).then((outcome) => {
          report(outcome, { key: 'launch-set.started' });
        });
      },
      editLaunchTerminals: (projectKey) => {
        setEditingLaunch({ projectKey, problems: [] });
      },
      closeShell: (key, shellId) => {
        void api.invoke('shell:close', key, shellId);
      },
      show: (key, tab) => {
        void api.invoke('layout:show', key, tab);
      },
      place: (key, pane, target, edge) => {
        void api.invoke('layout:place', key, pane, target, edge);
      },
      unplace: (key, pane) => {
        void api.invoke('layout:unplace', key, pane);
      },
      resize: (key, path, index, delta) => {
        void api.invoke('layout:resize', key, path, index, delta);
      },
      open: (key) => {
        selectInstance(key);
      },
      detach: (key, pane) => {
        void api.invoke('window:detach', key, pane);
      },
      bringBack: (key, pane) => {
        void api.invoke('window:bring-back', key, pane);
      },
      sendSelection: (key, server, text) => {
        void api
          .invoke('command:send-text', key, server, text, !unfiltered.has(key))
          .then((sent) => {
            if (!sent.ok) setNotice(sent.error);
            else if (!sent.filtered) setNotice({ key: 'support.not-filtered' });
            else {
              setSelectionMasked(sent.masked);
              setNotice({ key: 'support.selection-sent' });
            }
          });
      },
    }),
    [api, report, unfiltered],
  );

  const flow = useCallback(
    (key: string): WorkflowActions => ({
      run: () => {
        void api.invoke('workflow:run', key).then((outcome) => {
          report(outcome, undefined);
        });
      },
      gate: (stepId, decision, comment) => {
        void api.invoke('workflow:gate', key, stepId, decision, comment).then((outcome) => {
          report(outcome, undefined);
        });
      },
      mode: (stepId, mode) => {
        void api.invoke('workflow:mode', key, stepId, mode).then((outcome) => {
          report(outcome, undefined);
        });
      },
      model: (stepId, model) => {
        void api.invoke('workflow:model', key, stepId, model).then((outcome) => {
          report(outcome, undefined);
        });
      },
      skip: (stepId) => {
        void api.invoke('workflow:skip', key, stepId).then((outcome) => {
          report(outcome, undefined);
        });
      },
      addReview: (review) => {
        void api.invoke('workflow:add-review', key, review).then((outcome) => {
          report(outcome, undefined);
        });
      },
      saveAsTemplate: (name) => {
        void api.invoke('workflow:save-template', key, name).then((outcome) => {
          report(outcome, { key: 'workflow.saved' });
        });
      },
    }),
    [api, report],
  );

  const preview = useCallback(
    (choice: LaunchChoice) => api.invoke('launch:preview', choice),
    [api],
  );
  const startLaunch = (choice: LaunchChoice) => {
    setLaunching(undefined);
    void api.invoke('instance:launch', choice).then((outcome) => {
      if (outcome.ok) {
        if (reviewing !== undefined) {
          decide(reviewing, 'approved', `Started the instance ${outcome.key}.`);
          setReviewing(undefined);
        }
        setNotice(undefined);
        setTicketId(undefined);
        setSelected(outcome.key);
      } else {
        // Refused before any terminal opened: the card comes back as it was.
        setNotice(outcome.error);
        setLaunching(choice);
      }
    });
  };

  if (!overview) return <p className="loading">{translator('en')('app.loading')}</p>;
  // The adopted session's row comes back under its instance's key: selected again.
  const adoptedRow =
    adopting === undefined
      ? undefined
      : overview.instances.find((i) => i.sessionId === adopting && i.instanceId !== undefined);
  if (adoptedRow) {
    setAdopting(undefined);
    setSelected(adoptedRow.key);
  }
  const t = translator(overview.language, overview.pseudo);
  const listed = notDocked(overview.instances, workspace.launches);
  const dock = dockState(overview.instances, workspace);
  const inProject = listed.instances.filter(
    (i) => project === undefined || i.projectKey === project,
  );
  const sleeping = inProject.filter((i) => i.status === 'sleeping').length;
  const instances = showSleeping ? inProject : inProject.filter((i) => i.status !== 'sleeping');
  const visible = { ...overview, instances };
  const current = overview.instances.find((i) => i.key === selected);
  const shownRuns = commandRuns.key === current?.key ? commandRuns.runs : [];
  const launch = workspace.launches.find((l) => l.instanceId === selected);
  const shownTicket =
    ticketId === undefined ? undefined : overview.tickets.find((tk) => tk.id === ticketId);
  const startTicket = (id: string) => {
    const ticket = overview.tickets.find((tk) => tk.id === id);
    const key = project ?? ticket?.projectKeys[0];
    setLaunching({ ticket: id, ...(key !== undefined ? { project: key } : {}) });
  };
  /** Everything the palette reaches: the header's actions, then instances, projects, tickets, notes. */
  const paletteItems = (): PaletteItem[] => [
    {
      id: 'new-instance',
      kind: 'action',
      label: t('launch.new'),
      run: () => {
        setLaunching(project !== undefined ? { project } : {});
      },
    },
    {
      id: 'agents',
      kind: 'action',
      label: t('agents.open'),
      run: () => {
        setAgents({});
      },
    },
    {
      id: 'new-master',
      kind: 'action',
      label: t('master.new'),
      run: () => {
        setNewMaster(true);
      },
    },
    {
      id: 'new-support',
      kind: 'action',
      label: t('support.new'),
      run: () => {
        setNewSupport(true);
      },
    },
    {
      id: 'journal',
      kind: 'action',
      label: t('journal.open'),
      run: () => {
        openJournal(undefined);
      },
    },
    {
      id: 'longest-wait',
      kind: 'action',
      label: t('shortcut.longest-wait'),
      run: () => {
        void api.invoke('instance:longest-wait').then((key) => {
          if (key === undefined) setNotice({ key: 'shortcut.nothing' });
        });
      },
    },
    ...SETTINGS_SECTIONS.map((section): PaletteItem => ({
      id: `settings-${section}`,
      kind: 'setting',
      label: `${t('settings.open')} ${t(`settings.section.${section}`)}`,
      run: () => {
        openSettings(section);
      },
    })),
    ...overview.instances.map((i): PaletteItem => ({
      id: i.key,
      kind: 'instance',
      label: [instanceLabel(i, t), i.ticketId !== undefined ? i.title : undefined]
        .filter((part) => part !== undefined)
        .join(' '),
      run: () => {
        selectInstance(i.key);
      },
    })),
    ...overview.projects.map((p): PaletteItem => ({
      id: p.key,
      kind: 'project',
      label: `${p.key} ${p.name}`,
      run: () => {
        setProject(p.key);
      },
    })),
    ...overview.tickets.map((tk): PaletteItem => ({
      id: tk.id,
      kind: 'ticket',
      label: `${tk.id} ${tk.title}`,
      run: () => {
        setSelected(undefined);
        setServiceId(undefined);
        setTicketId(tk.id);
      },
    })),
    ...overview.written.map((n): PaletteItem => ({
      id: n.id,
      kind: 'note',
      label: noteLabel(n),
      run: () => {
        // On its ticket when it has one: the ticket outlives the instance.
        if (n.ticketId !== undefined) {
          setSelected(undefined);
          setServiceId(undefined);
          setTicketId(n.ticketId);
        } else if (n.instanceKey !== undefined) selectInstance(n.instanceKey);
      },
    })),
  ];
  const startOrchestrator = () => {
    setDockOpen(true);
    void api.invoke('instance:launch', { role: 'orchestrator' }).then((outcome) => {
      if (!outcome.ok) setNotice(outcome.error);
    });
  };
  const resumeOrchestrator = (key: string) => {
    setDockOpen(true);
    act.resume(key);
  };
  const awayViews = new Set(workspace.views ?? []);
  /** A view in a window of its own comes to the front; otherwise it is shown here. */
  const detachView = (pane: string) => {
    void api.invoke('window:detach', VIEW_WINDOW_KEY, pane);
  };
  const openJournal = (day: string | undefined) => {
    if (awayViews.has('journal')) {
      detachView('journal');
      return;
    }
    setJournal((before) => before ?? {});
    void api.invoke('journal:get', day).then((view) => {
      setJournal({ view });
    });
  };

  const selectInstance = (key: string | undefined) => {
    setTicketId(undefined);
    setServiceId(undefined);
    setSelected(key);
  };
  const shownService = overview.services.find((s) => s.id === serviceId);
  const serviceRun = runs.find((r) => r.id === serviceId);
  const serviceActs: ServiceActions = {
    start: (id) => {
      void api.invoke('service:start', id).then((outcome) => {
        report(outcome, undefined);
      });
    },
    stop: (id) => {
      void api.invoke('service:stop', id);
    },
    restart: (id) => {
      void api.invoke('service:restart', id).then((outcome) => {
        report(outcome, undefined);
      });
    },
    edit: (id) => {
      setEditingService({ id, problems: [] });
    },
    remove: (id) => {
      void api.invoke('service:remove', id).then((outcome) => {
        report(outcome, { key: 'services.removed' });
        if (outcome.ok) setServiceId(undefined);
      });
    },
  };
  const saveService = (draft: ServiceDraftView) => {
    void api.invoke('service:save', draft).then((result) => {
      if (result.ok) {
        const card = editingService?.card;
        if (card !== undefined) decide(card.id, 'approved', `Saved the service ${draft.name}.`);
        setEditingService(undefined);
        setNotice({ key: 'services.saved' });
        setTicketId(undefined);
        setSelected(undefined);
        setServiceId(result.id);
      } else if ('problems' in result) {
        setEditingService((before) => ({
          ...(before?.card !== undefined ? { card: before.card } : {}),
          ...(draft.id !== undefined ? { id: draft.id } : {}),
          problems: result.problems,
        }));
      } else {
        setEditingService((before) => ({
          ...(before?.card !== undefined ? { card: before.card } : {}),
          ...(draft.id !== undefined ? { id: draft.id } : {}),
          problems: [],
          error: result.error,
        }));
      }
    });
  };

  return (
    <div className="app">
      <header>
        <h1>{t('app.title')}</h1>
        {overview.demo && <p className="banner">{t('app.demo')}</p>}
        <Quotas
          overview={overview}
          t={t}
          probing={probing}
          onProbe={() => {
            setProbing(true);
            void api.invoke('quotas:probe').then((outcome) => {
              setProbing(false);
              setNotice(outcome.ok ? { key: 'quota.probed' } : outcome.error);
            });
          }}
        />
        <div className="tools">
          {/* The demo opens the card too: its preview is fabricated, and it starts nothing. */}
          <button
            type="button"
            className="action primary"
            onClick={() => {
              setLaunching(project !== undefined ? { project } : {});
            }}
          >
            {t('launch.new')}
          </button>
          <button
            type="button"
            className="action"
            onClick={() => {
              setAgents({});
              readAgents();
            }}
          >
            {t('agents.open')}
          </button>
          <button
            type="button"
            className="action"
            onClick={() => {
              setNewMaster(true);
            }}
          >
            {t('master.new')}
          </button>
          <button
            type="button"
            className="action"
            onClick={() => {
              setNewSupport(true);
            }}
          >
            {t('support.new')}
          </button>
          <button
            type="button"
            className="action"
            onClick={() => {
              openJournal(undefined);
            }}
          >
            {t('journal.open')}
          </button>
          <button
            type="button"
            className="action"
            title="Ctrl+K"
            onClick={() => {
              setPalette(true);
            }}
          >
            {t('palette.open')}
          </button>
          <button
            type="button"
            className="action"
            title="Ctrl+,"
            onClick={() => {
              openSettings('setup');
            }}
          >
            {t('settings.open')}
          </button>
          <OrchestratorButton
            state={dock}
            t={t}
            onStart={startOrchestrator}
            onResume={resumeOrchestrator}
          />
          <button
            type="button"
            className="action"
            onClick={() => {
              void api.invoke('instance:longest-wait').then((key) => {
                if (key === undefined) setNotice({ key: 'shortcut.nothing' });
                else setNotice(undefined);
              });
            }}
          >
            {t('shortcut.longest-wait')}
          </button>
          <label>
            {t('settings.language')}{' '}
            <select
              value={overview.language}
              onChange={(event) => {
                const next = LANGUAGES.find((l) => l === event.target.value);
                if (next !== undefined) {
                  void api.invoke('settings:language', next).then((outcome) => {
                    if (!outcome.ok) setNotice(outcome.error);
                  });
                }
              }}
            >
              {LANGUAGES.map((language: Language) => (
                <option key={language} value={language}>
                  {t(`language.${language}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <CardsStrip
        cards={overview.cards}
        t={t}
        onReview={(card) => {
          if (card.kind === 'dispatch') {
            setReviewing(card.id);
            setLaunching(cardChoice(card));
          } else if (card.kind === 'agent') {
            setReviewing(card.id);
            setAgents({ opening: { mode: 'create', draft: cardDraft(card) } });
            readAgents();
          } else if (card.kind === 'service') {
            setEditingService({ problems: [], card: { id: card.id, form: cardService(card) } });
          } else if (card.kind === 'command') {
            void api.invoke('command:run', card.id).then((outcome) => {
              report(outcome, {
                key: 'support.run-typed',
                params: { server: cardServer(card) ?? '' },
              });
            });
          } else if (card.kind === 'workflow') {
            void api.invoke('card:decide', card.id, 'approved').then((outcome) => {
              setNotice(outcome.ok ? { key: 'cards.approved' } : outcome.error);
            });
          } else {
            const project = cardChoice(card).project;
            void api.invoke('tickets:sync', project).then((outcome) => {
              if (outcome.ok) {
                decide(card.id, 'approved', `Synced ${project ?? 'every linked project'}.`);
                setNotice({ key: 'cards.approved' });
              } else setNotice(outcome.error);
            });
          }
        }}
        onReject={(card) => {
          decide(card.id, 'rejected');
        }}
      />
      {(overview.error ?? notice ?? overview.notes[0]) !== undefined && (
        <div className="messages" role="status">
          {overview.error && (
            <p className="error">
              <MessageText message={overview.error} t={t} />
            </p>
          )}
          {notice && (
            <p className="notice">
              <MessageText message={notice} t={t} />
            </p>
          )}
          {notice?.key === 'support.selection-sent' && (
            <MaskedList masked={selectionMasked} t={t} />
          )}
          {overview.notes.map((note) => (
            <p key={`${note.key}${JSON.stringify(note.params ?? {})}`} className="note">
              <MessageText message={note} t={t} />
            </p>
          ))}
        </div>
      )}
      {force && (
        <ForceConfirm
          question={force}
          t={t}
          onKeep={() => {
            setForce(undefined);
          }}
          onForce={() => {
            setForce(undefined);
            act.lifecycle(force.key, force.action, true);
          }}
        />
      )}
      <main>
        <nav className="projects" aria-label={t('projects.heading')}>
          <h2>{t('projects.heading')}</h2>
          {overview.projects.length === 0 ? (
            <p className="empty">{t('projects.empty')}</p>
          ) : (
            <ul>
              <li>
                <button
                  type="button"
                  className={project === undefined ? 'row selected' : 'row'}
                  onClick={() => {
                    setProject(undefined);
                  }}
                >
                  {t('projects.all')}
                </button>
              </li>
              {overview.projects.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={project === p.key ? 'row selected' : 'row'}
                    title={p.path}
                    onClick={() => {
                      setProject(p.key);
                    }}
                  >
                    <Data>{p.key}</Data>{' '}
                    <span className="muted">
                      <Data>{p.name}</Data>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <TicketPanel
            // Another list, or its filter changed: it starts from what is remembered.
            key={`${project ?? '*'} ${overview.ticketFilters[project ?? '*'] ?? ''}`}
            overview={overview}
            project={project}
            selected={ticketId}
            t={t}
            onSelect={(id) => {
              setSelected(undefined);
              setServiceId(undefined);
              setTicketId(id);
            }}
            onStart={startTicket}
            onFilter={(scope, text) => {
              void api.invoke('tickets:filter', scope, text).then((outcome) => {
                if (!outcome.ok) setNotice(outcome.error);
              });
            }}
            onSync={async (key) => {
              const outcome = await api.invoke('tickets:sync', key);
              setNotice(outcome.ok ? { key: 'tickets.synced-now' } : outcome.error);
            }}
          />
          <ServiceList
            services={overview.services}
            runs={runs}
            selected={serviceId}
            t={t}
            onSelect={(id) => {
              setSelected(undefined);
              setTicketId(undefined);
              setServiceId(id);
            }}
            onNew={() => {
              setEditingService({ problems: [] });
            }}
          />
        </nav>
        <section className="instances" aria-label={t('instances.heading')}>
          <h2>{t('instances.heading')}</h2>
          <LaunchList
            launches={listed.launches}
            selected={selected}
            t={t}
            onSelect={selectInstance}
          />
          <InstanceList overview={visible} selected={selected} t={t} onSelect={selectInstance} />
          {sleeping > 0 && (
            <label className="toggle">
              <input
                type="checkbox"
                checked={showSleeping}
                onChange={(event) => {
                  setShowSleeping(event.target.checked);
                }}
              />{' '}
              {t('instances.show-sleeping', { count: sleeping })}
            </label>
          )}
        </section>
        <section className="detail-pane">
          {shownService && (
            <ServiceDetail
              key={shownService.id}
              service={shownService}
              run={serviceRun}
              t={t}
              actions={serviceActs}
              logs={
                serviceRun?.terminalId !== undefined ? (
                  <div className="terminal-body service-logs" aria-label={t('service.logs')}>
                    <TerminalPane
                      key={serviceRun.terminalId}
                      id={serviceRun.terminalId}
                      views={views}
                      api={api}
                      wsl={shownService.side.startsWith('wsl:')}
                      t={t}
                    />
                  </div>
                ) : (
                  <p className="muted">{t('service.no-logs')}</p>
                )
              }
            />
          )}
          {!shownService && launch && (
            <LaunchPanel
              launch={launch}
              views={views}
              api={api}
              t={t}
              onDismiss={() => {
                void api.invoke('launch:dismiss', launch.instanceId);
              }}
              onBack={() => {
                // A refused start: the card comes back with every choice made.
                void api.invoke('launch:dismiss', launch.instanceId);
                setLaunching(launch.choice);
              }}
            />
          )}
          {shownService ? null : shownTicket && awayViews.has(`ticket:${shownTicket.id}`) ? (
            <div className="detail elsewhere">
              <p className="muted">{t('layout.view-detached')}</p>
              <button
                type="button"
                className="action"
                onClick={() => {
                  void api.invoke('window:bring-back', VIEW_WINDOW_KEY, `ticket:${shownTicket.id}`);
                }}
              >
                {t('layout.bring-back')}
              </button>
            </div>
          ) : shownTicket ? (
            <>
              <div className="view-tools">
                <button
                  type="button"
                  className="tab-tool"
                  title={t('layout.detach')}
                  aria-label={t('layout.detach')}
                  onClick={() => {
                    detachView(`ticket:${shownTicket.id}`);
                  }}
                >
                  ⧉
                </button>
              </div>
              <TicketDetailView
                ticket={shownTicket}
                detail={ticketDetail?.id === shownTicket.id ? ticketDetail.detail : undefined}
                error={
                  ticketDetail?.id === shownTicket.id && ticketDetail.error
                    ? t(ticketDetail.error.key, ticketDetail.error.params)
                    : undefined
                }
                t={t}
                notes={overview.written.filter((n) => n.ticketId === shownTicket.id)}
                canStart
                onStart={startTicket}
                onSelectInstance={(key) => {
                  selectInstance(key);
                }}
              />
            </>
          ) : (
            <InstanceDetail
              instance={current}
              now={overview.now}
              t={t}
              onOpenTerminal={(key) => {
                void api.invoke('instance:open-terminal', key).then((outcome) => {
                  report(outcome, { key: 'detail.opened' });
                });
              }}
              tickets={overview.tickets}
              notes={overview.written.filter(
                (n) => current !== undefined && n.instanceKey === current.key,
              )}
              onAdopt={(key, ticket) => {
                const sessionId = current?.sessionId;
                void api.invoke('session:adopt', key, ticket).then((outcome) => {
                  report(outcome, { key: 'detail.adopted-done' });
                  if (outcome.ok) setAdopting(sessionId);
                });
              }}
              onFocus={(key) => {
                act.focus(key);
              }}
              sessionInApp={
                current !== undefined && workspace.instances[current.key]?.session !== undefined
              }
            />
          )}
          {!shownService && !shownTicket && current?.feature !== undefined && (
            <FeaturePanel instance={current} t={t} onSelect={selectInstance} />
          )}
          {!shownService && !shownTicket && current?.support !== undefined && (
            <SupportPanel
              instance={current}
              t={t}
              onOpenSsh={(server) => {
                void api.invoke('shell:open-ssh', current.key, server).then((outcome) => {
                  report(outcome, undefined);
                });
              }}
            />
          )}
          {!shownService && !shownTicket && current?.support !== undefined && (
            <SupportRuns
              runs={shownRuns}
              filtered={!unfiltered.has(current.key)}
              t={t}
              onFilter={(enabled) => {
                setUnfiltered((before) => {
                  const next = new Set(before);
                  if (enabled) next.delete(current.key);
                  else next.add(current.key);
                  return next;
                });
              }}
              onSend={(card) => {
                void api.invoke('command:send', card, !unfiltered.has(current.key)).then((sent) => {
                  if (!sent.ok) setNotice(sent.error);
                  else readRuns(current.key);
                });
              }}
            />
          )}
          {!shownService && !shownTicket && current?.workflow !== undefined && (
            <WorkflowPanel
              key={current.key}
              instance={current}
              models={overview.models}
              sessionRunning={workspace.instances[current.key]?.session?.running === true}
              t={t}
              actions={flow(current.key)}
            />
          )}
          {!shownService && !shownTicket && current?.instanceId !== undefined && (
            <TerminalsPanel
              instance={current}
              terminals={workspace.instances[current.key]}
              views={views}
              api={api}
              t={t}
              act={act}
              launchSet={
                overview.projects.find((p) => p.key === current.projectKey)?.terminals !== undefined
              }
              others={overview.instances}
              allTerminals={workspace.instances}
            />
          )}
        </section>
      </main>
      <OrchestratorDock
        state={dock}
        open={dockOpen}
        views={views}
        api={api}
        t={t}
        onStart={startOrchestrator}
        onResume={resumeOrchestrator}
        onToggle={() => {
          setDockOpen(!dockOpen);
        }}
      />
      {agents && (
        <AgentsDialog
          view={agents.view}
          projects={overview.projects.map((p) => p.key)}
          t={t}
          {...(agents.opening ? { opening: agents.opening } : {})}
          onSave={saveAgent}
          onClose={() => {
            setAgents(undefined);
            setReviewing(undefined);
          }}
        />
      )}
      {launching && (
        <DispatchCard
          // A new card for each choice it opens with: its fields start from it.
          key={JSON.stringify(launching)}
          projects={overview.projects}
          tickets={overview.tickets}
          efforts={overview.efforts}
          templates={overview.templates}
          models={overview.models}
          onEditTemplates={() => {
            setEditingTemplates(true);
          }}
          initial={launching}
          {...(launching.master !== undefined
            ? {
                masterName:
                  overview.instances.find((i) => i.key === launching.master)?.feature?.name ??
                  launching.master.slice(0, 8),
              }
            : {})}
          t={t}
          preview={preview}
          onStart={startLaunch}
          onCancel={() => {
            setLaunching(undefined);
            setReviewing(undefined);
          }}
          onAnother={setLaunching}
          onFetch={(key) => api.invoke('project:fetch', key)}
        />
      )}
      {newMaster && (
        <MasterDialog
          tickets={overview.tickets.filter((tk) => tk.state === 'open')}
          t={t}
          onStart={(choice) => {
            setNewMaster(false);
            void api.invoke('instance:launch', choice).then((outcome) => {
              if (outcome.ok) selectInstance(outcome.key);
              else setNotice(outcome.error);
            });
          }}
          onCancel={() => {
            setNewMaster(false);
          }}
        />
      )}
      {settings !== undefined && (
        <SettingsDialog
          section={settings}
          setup={setup}
          projects={overview.projects}
          appearance={overview.appearance ?? DEFAULT_APPEARANCE}
          language={overview.language}
          quotaProbeMinutes={overview.quotaProbeMinutes}
          demo={overview.demo}
          t={t}
          onSection={setSettings}
          onClose={() => {
            setSettings(undefined);
          }}
          onCheck={checkSetup}
          onAppearance={(appearance) => {
            void api.invoke('settings:appearance', appearance).then((outcome) => {
              report(outcome, undefined);
            });
          }}
          onImportScheme={() => {
            void api.invoke('settings:import-scheme').then((outcome) => {
              report(outcome, undefined);
            });
          }}
          onLanguage={(language) => {
            void api.invoke('settings:language', language).then((outcome) => {
              report(outcome, undefined);
            });
          }}
          onQuotaProbe={(minutes) => {
            void api.invoke('settings:quota-probe', minutes).then((outcome) => {
              report(outcome, undefined);
            });
          }}
          onAddProject={() => {
            void api.invoke('project:add').then((outcome) => {
              report(outcome, outcome.ok ? { key: 'settings.projects.added' } : undefined);
              if (outcome.ok) checkSetup();
            });
          }}
          onOpenAgents={() => {
            setSettings(undefined);
            setAgents({});
            readAgents();
          }}
        />
      )}
      {welcomeDue && settings === undefined && (
        <WelcomeDialog
          checks={setup?.checks ?? []}
          t={t}
          onConfigure={() => {
            setWelcomeDone(true);
            openSettings('setup');
          }}
          onSkip={() => {
            setWelcomeDone(true);
          }}
          onDismiss={() => {
            setWelcomeDone(true);
            void api.invoke('settings:welcome-dismissed').then((outcome) => {
              report(outcome, undefined);
            });
          }}
        />
      )}
      {palette && (
        <PaletteDialog
          t={t}
          items={paletteItems()}
          onClose={() => {
            setPalette(false);
          }}
        />
      )}
      {journal && (
        <JournalDialog
          view={journal.view}
          t={t}
          onDay={openJournal}
          onAdd={async (kind, text, day) => {
            const outcome = await api.invoke('journal:add', kind, text, day);
            if (outcome.ok) openJournal(day);
            else setNotice(outcome.error);
            return outcome;
          }}
          onTick={(id) => {
            void api.invoke('journal:tick', id).then((outcome) => {
              if (outcome.ok) openJournal(journal.view?.day);
              else setNotice(outcome.error);
            });
          }}
          onOpen={(key) => {
            setJournal(undefined);
            selectInstance(key);
          }}
          onClose={() => {
            setJournal(undefined);
          }}
          onDetach={() => {
            setJournal(undefined);
            detachView('journal');
          }}
        />
      )}
      {newSupport && (
        <SupportDialog
          sides={supportSides(overview.projects)}
          {...(overview.supportTemplate !== undefined
            ? { template: overview.supportTemplate }
            : {})}
          t={t}
          onSaveTemplate={(template) => api.invoke('settings:support-template', template)}
          onStart={(choice) => {
            setNewSupport(false);
            void api.invoke('instance:launch', choice).then((outcome) => {
              if (outcome.ok) selectInstance(outcome.key);
              else setNotice(outcome.error);
            });
          }}
          onCancel={() => {
            setNewSupport(false);
          }}
        />
      )}
      {editingLaunch && (
        <LaunchSetEditor
          projectKey={editingLaunch.projectKey}
          terminals={
            overview.projects.find((p) => p.key === editingLaunch.projectKey)?.terminals ?? []
          }
          problems={editingLaunch.problems}
          {...(editingLaunch.error !== undefined ? { error: editingLaunch.error } : {})}
          t={t}
          onSave={(list) => {
            const projectKey = editingLaunch.projectKey;
            void api.invoke('project:terminals', projectKey, list).then((result) => {
              if (result.ok) {
                setEditingLaunch(undefined);
                setNotice({ key: 'launch-set.saved' });
              } else if ('problems' in result) {
                setEditingLaunch({ projectKey, problems: result.problems });
              } else {
                setEditingLaunch({ projectKey, problems: [], error: result.error });
              }
            });
          }}
          onClose={() => {
            setEditingLaunch(undefined);
          }}
        />
      )}
      {editingService && (
        <ServiceEditor
          services={overview.services}
          projects={overview.projects.map((p) => p.key)}
          editing={overview.services.find((s) => s.id === editingService.id)}
          {...(editingService.card !== undefined ? { initial: editingService.card.form } : {})}
          t={t}
          problems={editingService.problems}
          {...(editingService.error !== undefined ? { error: editingService.error } : {})}
          onSave={saveService}
          onClose={() => {
            setEditingService(undefined);
          }}
        />
      )}
      {editingTemplates && (
        <TemplateEditor
          templates={overview.templates}
          models={overview.models}
          t={t}
          onSave={(draft) => api.invoke('templates:save', draft)}
          onClose={() => {
            setEditingTemplates(false);
          }}
        />
      )}
    </div>
  );
}
