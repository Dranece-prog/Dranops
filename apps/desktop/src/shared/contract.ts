// The one contract between the main process and the window. Both sides import
// these types; the preload script only forwards the channels listed here.

import type { Language, SessionStatus } from '@dranops/core';

import type { MessageKey } from './i18n.js';

/** A text the window translates: a key and its values. */
export interface Message {
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface ProjectView {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** `host` or `wsl:<distro>`. */
  readonly environment: string;
  readonly path: string;
}

export interface TicketView {
  readonly id: string;
  readonly title: string;
  readonly state: 'open' | 'closed';
  readonly projectKeys: readonly string[];
}

/** One instance, or one session Dranops did not start. */
export interface InstanceView {
  /** Stable across passes: the instance id, else the session id. */
  readonly key: string;
  readonly sessionId: string;
  readonly instanceId?: string;
  readonly title?: string;
  readonly projectKey?: string;
  readonly ticketId?: string;
  readonly branch?: string;
  readonly status: SessionStatus;
  /** The tool asked about, the background tasks, the failure. */
  readonly detail?: string;
  readonly since?: string;
  readonly costUsd?: number;
  readonly contextPercent?: number;
  readonly lastAnswer?: string;
  readonly lastAnswerAt?: string;
  readonly cwd?: string;
  /** `host` or `wsl:<distro>`. */
  readonly environment: string;
}

export interface QuotaView {
  readonly window: 'five-hour' | 'seven-day';
  /** Undefined once the window has reset since the reading. */
  readonly used?: number;
  readonly resetsAt?: string;
  readonly expired: boolean;
  /** When the figure was read. */
  readonly at: string;
}

/** Everything the window shows, pushed by the main process after each pass. */
export interface Overview {
  readonly now: string;
  readonly language: Language;
  readonly demo: boolean;
  /** Translated text is marked, for the test that finds text bypassing `t()`. */
  readonly pseudo: boolean;
  readonly projects: readonly ProjectView[];
  readonly tickets: readonly TicketView[];
  /** Needs you first, oldest wait first. */
  readonly instances: readonly InstanceView[];
  readonly quotas: readonly QuotaView[];
  /** Things the user should know about the overview itself (a stopped distribution). */
  readonly notes: readonly Message[];
  /** Set when the last pass failed: the figures shown are the previous ones. */
  readonly error?: Message;
}

/** What a terminal printed so far, to draw it again when its view opens. */
export interface TerminalReplay {
  readonly text: string;
  /** Output batches numbered up to this one are in the text; later ones come as events. */
  readonly seq: number;
  /** Set once the program has ended. */
  readonly exitCode?: number;
}

/** The answer to an action: done, or why not. */
export type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: Message };

/** Calls from the window, answered by the main process. */
export interface Invokes {
  'overview:get': { args: []; result: Overview };
  /** Which instance the window displays (undefined: none), for "seen" and notifications. */
  'instance:show': { args: [key: string | undefined]; result: undefined };
  'instance:open-terminal': { args: [key: string]; result: Outcome };
  /** Starts an agent session on a ticket in a new terminal, as `dranops start --ticket`. */
  'ticket:start-terminal': { args: [ticketId: string]; result: Outcome };
  /** The key of the instance waiting the longest for the user, if any. */
  'instance:longest-wait': { args: []; result: string | undefined };
  'settings:language': { args: [language: Language]; result: Outcome };
  /** What a terminal printed so far; undefined when it is not open. */
  'terminal:attach': { args: [id: string]; result: TerminalReplay | undefined };
  /** Keys and pasted text, as the terminal encodes them. */
  'terminal:write': { args: [id: string, data: string]; result: undefined };
  'terminal:resize': { args: [id: string, cols: number, rows: number]; result: undefined };
}

/** Messages from the main process to the window. */
export interface Events {
  'overview:update': Overview;
  /** Display this instance (a notification or the shortcut asked for it). */
  'instance:focus': string;
  'terminal:data': { readonly id: string; readonly data: string; readonly seq: number };
  'terminal:exit': { readonly id: string; readonly code: number };
}

export type InvokeChannel = keyof Invokes;
export type EventChannel = keyof Events;

/** Every channel, so the preload script forwards these and nothing else. */
export const INVOKE_CHANNELS = [
  'overview:get',
  'instance:show',
  'instance:open-terminal',
  'ticket:start-terminal',
  'instance:longest-wait',
  'settings:language',
  'terminal:attach',
  'terminal:write',
  'terminal:resize',
] as const satisfies readonly InvokeChannel[];

export const EVENT_CHANNELS = [
  'overview:update',
  'instance:focus',
  'terminal:data',
  'terminal:exit',
] as const satisfies readonly EventChannel[];

/** What the preload script exposes to the window as `window.dranops`. */
export interface DesktopApi {
  invoke<K extends InvokeChannel>(
    channel: K,
    ...args: Invokes[K]['args']
  ): Promise<Invokes[K]['result']>;
  /** Returns the function that stops listening. */
  on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void;
}
