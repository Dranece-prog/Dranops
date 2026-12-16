// The window's terminals, kept outside React: each xterm.js terminal and its
// element are made once and moved between places, so switching tabs is
// instant and never redraws the output from the start.

import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

import type { ColourScheme } from '@dranops/core';

import type { DesktopApi } from '../shared/contract.js';
import { ReplayGate } from './replay-gate.js';
import { terminalTheme } from './terminal-theme.js';
import { keyAction, NEWLINE, pasteData } from './terminal-input.js';

const PLATFORM = navigator.userAgent.includes('Mac') ? 'darwin' : 'other';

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
  /** Tells when the terminal comes on screen; made after xterm's own. */
  watcher?: IntersectionObserver;
  /** On screen, as xterm sees it too. */
  visible: boolean;
}

const darkQuery = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)');

export class TerminalViews {
  private readonly entries = new Map<string, Entry>();
  private readonly exitListeners = new Set<(id: string, code: number) => void>();
  private readonly searchListeners = new Set<(id: string) => void>();
  /** Raised each time a terminal is dropped, so a place still showing it mounts the new one. */
  private readonly generations = new Map<string, number>();

  generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }

  private scheme: ColourScheme | undefined;

  constructor(private readonly api: DesktopApi) {
    // A theme chosen in the settings, or the system's changing, recolours them.
    darkQuery().addEventListener('change', () => {
      this.recolour();
    });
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

  /** Told when the user asks to search a terminal from the keyboard. */
  onSearch(listener: (id: string) => void): () => void {
    this.searchListeners.add(listener);
    return () => this.searchListeners.delete(listener);
  }

  /** Sends text as a paste: in one piece, bracketed when the program asked for it. */
  paste(id: string, text: string): void {
    const entry = this.entries.get(id);
    if (!entry || text === '') return;
    const data = pasteData(text, entry.term.modes.bracketedPasteMode);
    void this.api.invoke('terminal:write', id, data);
    entry.term.focus();
  }

  /** The whole output, scrollback included, as plain text. */
  /** What the user selected in a terminal; empty when nothing is. */
  selection(id: string): string {
    return this.entries.get(id)?.term.getSelection() ?? '';
  }

  text(id: string): string {
    const entry = this.entries.get(id);
    if (!entry) return '';
    const buffer = entry.term.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < buffer.length; row += 1) {
      const line = buffer.getLine(row);
      if (!line) continue;
      const text = line.translateToString(true);
      // A wrapped row continues the one before it.
      const previous = lines.pop();
      if (previous === undefined) lines.push(text);
      else if (line.isWrapped) lines.push(previous + text);
      else lines.push(previous, text);
    }
    while (lines.at(-1) === '') lines.pop();
    return lines.join('\n');
  }

  clear(id: string): void {
    this.entries.get(id)?.term.clear();
  }

  /** Finds the next (or previous) match; false when there is none. */
  find(id: string, query: string, backwards: boolean): boolean {
    const entry = this.entries.get(id);
    if (!entry || query === '') return false;
    return backwards ? entry.search.findPrevious(query) : entry.search.findNext(query);
  }

  /** The imported colours, or none for the theme's own; every terminal follows. */
  setScheme(scheme: ColourScheme | undefined): void {
    if (JSON.stringify(scheme) === JSON.stringify(this.scheme)) return;
    this.scheme = scheme;
    this.recolour();
  }

  private recolour(): void {
    const theme = terminalTheme(this.scheme, darkQuery().matches);
    for (const entry of this.entries.values()) entry.term.options.theme = theme;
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
      theme: terminalTheme(this.scheme, darkQuery().matches),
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
    // Selecting copies, as in most terminals.
    term.onSelectionChange(() => {
      const selected = term.getSelection();
      if (selected !== '') void this.api.invoke('clipboard:write', selected);
    });
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const action = keyAction(
        {
          key: event.key,
          ctrl: event.ctrlKey,
          shift: event.shiftKey,
          alt: event.altKey,
          meta: event.metaKey,
        },
        term.hasSelection(),
        PLATFORM,
      );
      if (action === 'pass') return true;
      event.preventDefault();
      if (action === 'copy') {
        const selected = term.getSelection();
        if (selected !== '') void this.api.invoke('clipboard:write', selected);
        term.clearSelection();
      } else if (action === 'paste') {
        void this.api.invoke('clipboard:read').then((text) => {
          this.paste(id, text);
        });
      } else if (action === 'newline') {
        void this.api.invoke('terminal:write', id, NEWLINE);
      } else {
        for (const listener of this.searchListeners) listener(id);
      }
      return false;
    });
    const entry: Entry = {
      id,
      term,
      fit,
      search,
      element,
      gate,
      opened: false,
      visible: false,
    };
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
    // xterm pauses its drawing while it is off screen, and learns that it is
    // back on screen a moment after it is put there. A fit before that moment
    // leaves its view above the end of the output, as if the user had scrolled
    // up, and it then stops following the output. So the fit waits for the
    // same signal, which reaches xterm first: its observer is the older one.
    const resize = () => {
      if (!entry.visible || !entry.element.isConnected || entry.element.clientWidth === 0) return;
      entry.fit.fit();
      void this.api.invoke('terminal:resize', id, entry.term.cols, entry.term.rows);
    };
    entry.observer?.disconnect();
    entry.observer = new ResizeObserver(resize);
    entry.observer.observe(container);
    const screen = entry.element.querySelector('.xterm-screen');
    if (!entry.watcher && screen) {
      entry.watcher = new IntersectionObserver((records) => {
        entry.visible = records.at(-1)?.isIntersecting === true;
        resize();
      });
      entry.watcher.observe(screen);
    }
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
    entry.watcher?.disconnect();
    entry.element.remove();
    entry.term.dispose();
    this.entries.delete(id);
    this.generations.set(id, this.generation(id) + 1);
  }
}
