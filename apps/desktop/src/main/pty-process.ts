// Entry of the utility process that runs the app's pseudo-terminals. Kept apart
// from the main process: a native module that leaks or crashes takes only this
// process down, and the main process starts a fresh one.

import { ptyHost } from './pty-host.js';
import type { HostReply, HostRequest } from './pty-protocol.js';
import { spawnPty } from './pty-spawn.js';

const port = process.parentPort;

const host = ptyHost({
  spawn: spawnPty,
  emit: (event) => {
    port.postMessage(event);
  },
  timers: {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout> | undefined);
    },
  },
});

function reply(n: number, result: unknown): void {
  const message: HostReply = { type: 'reply', n, result };
  port.postMessage(message);
}

port.on('message', (event: { data: HostRequest }) => {
  const request = event.data;
  switch (request.op) {
    case 'open':
      reply(request.n, host.open(request.id, request.spec));
      break;
    case 'replay':
      reply(request.n, host.replay(request.id));
      break;
    case 'write':
      host.write(request.id, request.data);
      break;
    case 'resize':
      host.resize(request.id, request.cols, request.rows);
      break;
    case 'close':
      host.close(request.id);
      break;
  }
});

process.on('exit', () => {
  host.closeAll();
});
