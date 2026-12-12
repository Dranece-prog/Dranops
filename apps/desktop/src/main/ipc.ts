// The main-process side of the contract: handlers and pushes, typed by channel.

import { ipcMain, type WebContents } from 'electron';

import type { EventChannel, Events, InvokeChannel, Invokes } from '../shared/contract.js';

type Handlers = {
  readonly [K in InvokeChannel]: (
    ...args: Invokes[K]['args']
  ) => Invokes[K]['result'] | Promise<Invokes[K]['result']>;
};

/** Registers one handler per channel; a missing one does not compile. */
export function handleAll(handlers: Handlers): void {
  for (const channel of Object.keys(handlers) as InvokeChannel[]) {
    const handler = handlers[channel] as (...args: unknown[]) => unknown;
    ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args));
  }
}

export function push<K extends EventChannel>(
  target: WebContents | undefined,
  channel: K,
  payload: Events[K],
): void {
  if (target && !target.isDestroyed()) target.send(channel, payload);
}
