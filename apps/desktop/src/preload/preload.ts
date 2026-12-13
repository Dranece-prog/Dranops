// Runs in the window's isolated world: exposes `window.dranops` and forwards the
// contract's channels only. The window never gets Node.js or Electron itself.

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';

import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type DesktopApi,
  type EventChannel,
  type InvokeChannel,
} from '../shared/contract.js';

const invokable: ReadonlySet<string> = new Set(INVOKE_CHANNELS);
const listenable: ReadonlySet<string> = new Set(EVENT_CHANNELS);

const api: DesktopApi = {
  invoke(channel: InvokeChannel, ...args: unknown[]) {
    if (!invokable.has(channel)) return Promise.reject(new Error(`Unknown channel ${channel}`));
    return ipcRenderer.invoke(channel, ...args) as never;
  },
  on(channel: EventChannel, listener: (payload: never) => void) {
    if (!listenable.has(channel)) throw new Error(`Unknown channel ${channel}`);
    const forward = (_event: IpcRendererEvent, payload: unknown) => {
      listener(payload as never);
    };
    ipcRenderer.on(channel, forward);
    return () => {
      ipcRenderer.removeListener(channel, forward);
    };
  },
  pathForFile(file: File) {
    return webUtils.getPathForFile(file);
  },
};

contextBridge.exposeInMainWorld('dranops', api);
