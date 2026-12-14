// The app's side of the tool bridge: listens on the endpoint of its data folder
// and answers each call, one line of JSON per message.

import { rmSync } from 'node:fs';
import net from 'node:net';

import type { ToolAnswer, ToolCaller } from './tool-answers.js';

export interface ToolServer {
  close(): Promise<void>;
}

export type Answer = (name: string, args: unknown, caller: ToolCaller) => Promise<ToolAnswer>;

interface Request {
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: {
    readonly name?: unknown;
    readonly arguments?: unknown;
    readonly instance?: unknown;
  };
}

function connection(socket: net.Socket, answer: Answer): void {
  let caller: ToolCaller = {};
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('error', () => {
    // The bridge ended with its session: nothing to answer any more.
  });
  const reply = (message: object) => {
    if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
  };
  const handle = async (request: Request) => {
    if (request.method === 'dranops/hello') {
      const instance = request.params?.instance;
      caller = typeof instance === 'string' && instance !== '' ? { instanceId: instance } : {};
      return;
    }
    if (request.id === undefined || request.id === null) return;
    if (request.method !== 'tools/call') {
      reply({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32601, message: 'Unknown method.' },
      });
      return;
    }
    const name = request.params?.name;
    let result: ToolAnswer;
    try {
      result =
        typeof name === 'string'
          ? await answer(name, request.params?.arguments, caller)
          : { text: 'A tool call needs the name of the tool.', isError: true };
    } catch (e) {
      result = { text: `Dranops failed: ${(e as Error).message}`, isError: true };
    }
    reply({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        content: [{ type: 'text', text: result.text }],
        ...(result.isError === true ? { isError: true } : {}),
      },
    });
  };
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      try {
        void handle(JSON.parse(line) as Request);
      } catch {
        // Not a line of the protocol.
      }
    }
  });
}

const listen = (server: net.Server, endpoint: string) =>
  new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
    server.once('error', resolve);
    server.listen(endpoint, () => {
      server.off('error', resolve);
      resolve(undefined);
    });
  });

/** Whether an app answers on the endpoint. */
const answered = (endpoint: string) =>
  new Promise<boolean>((resolve) => {
    const probe = net.connect(endpoint);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => {
      resolve(false);
    });
  });

/**
 * Serves the tools on the endpoint. Another app on the same data folder keeps it;
 * a socket file left by an app that ended is taken over.
 */
export async function serveTools(
  endpoint: string,
  answer: Answer,
): Promise<{ ok: true; server: ToolServer } | { ok: false; reason: string }> {
  const open = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    connection(socket, answer);
  });
  let failure = await listen(server, endpoint);
  if (failure?.code === 'EADDRINUSE') {
    if (await answered(endpoint)) {
      return { ok: false, reason: 'Another Dranops app serves the tools of this data folder.' };
    }
    if (process.platform !== 'win32') {
      rmSync(endpoint, { force: true });
      failure = await listen(server, endpoint);
    }
  }
  if (failure) return { ok: false, reason: failure.message };
  return {
    ok: true,
    server: {
      // A bridge stays connected as long as its session: close those too.
      close: () =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
          for (const socket of open) socket.destroy();
        }),
    },
  };
}
