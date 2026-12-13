// The window's terminals, kept outside React: each xterm.js terminal and its
// element are made once and moved between places, so switching tabs is
// instant and never redraws the output from the start.

import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

import type { DesktopApi } from '../shared/contract.js';
import { ReplayGate } from './replay-gate.js';

export interface TerminalView {
  readonly id: string;
  readonly term: Terminal;
  readonly search: SearchAddon;
  readonly element: HTMLElement;
  /** Set once the program ended. */
  exitCode?: number;
}

interface Entry extends TerminalView {
  readonly fit: FitAddon;
  readonly gate: ReplayGate;
  opened: boolean;
  observer?: ResizeObserver;
}

function theme(): ITheme {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  return dark
    ? {
        background: '#161615',
        foreground: '#ececea',
        cursor: '#ececea',
        selectionBackground: '#3d5a8a',
      }
    : {
        background: '#ffffff',
        foreground: '#1d1d1b',
        cursor: '#1d1d1b',
        selectionBackground: '#bcd0f2',
      };
}

export class TerminalViews {
  private readonly entries = new Map<string, Entry>();
  private readonly exitListeners = new Set<(id: string, code: number) => void>();

  constructor(private readonly api: DesktopApi) {
    api.on('terminal:data', ({ id, data, seq }) => {
      this.entries.get(id)?.gate.data(data, seq);
    });
    api.on('terminal:exit', ({ id, code }) => {
      const entry = this.entries.get(id);
      if (entry) entry.exitCode = code;
      for (const listener of this.exitListeners) listener(id, code);
    });
  }

  onExit(listener: (id: string, code: number) => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  get(id: string): TerminalView {
    return this.entry(id);
  }

  private entry(id: string): Entry {
    const known = this.entries.get(id);
    if (known) return known;
    const term = new Terminal({
      fontFamily: "'Cascadia Mono', Consolas, 'Courier New', monospace",
      fontSize: 13,
      scrollback: 10_000,
      allowProposedApi: true,
      theme: theme(),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    const element = document.createElement('div');
    element.className = 'terminal-surface';
    element.dataset.terminal = id;
    const gate = new ReplayGate((data) => {
      term.write(data);
    });
    term.onData((data) => {
      void this.api.invoke('terminal:write', id, data);
    });
    const entry: Entry = { id, term, fit, search, element, gate, opened: false };
    this.entries.set(id, entry);
    void this.api.invoke('terminal:attach', id).then((replay) => {
      if (replay?.exitCode !== undefined) entry.exitCode = replay.exitCode;
      gate.replay(replay);
    });
    return entry;
  }

  /** Shows the terminal in `container`; it keeps its content and scroll position. */
  mount(id: string, container: HTMLElement): void {
    const entry = this.entry(id);
    container.appendChild(entry.element);
    if (!entry.opened) {
      entry.term.open(entry.element);
      entry.opened = true;
    }
    const resize = () => {
      if (!entry.element.isConnected || entry.element.clientWidth === 0) return;
      entry.fit.fit();
      void this.api.invoke('terminal:resize', id, entry.term.cols, entry.term.rows);
    };
    entry.observer?.disconnect();
    entry.observer = new ResizeObserver(resize);
    entry.observer.observe(container);
    resize();
    entry.term.focus();
  }

  /** Takes the terminal off the screen without losing anything. */
  unmount(id: string, container: HTMLElement): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.observer?.disconnect();
    if (entry.element.parentElement === container) container.removeChild(entry.element);
  }

  /** Forgets a terminal that is closed for good. */
  dispose(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.observer?.disconnect();
    entry.element.remove();
    entry.term.dispose();
    this.entries.delete(id);
  }
}
