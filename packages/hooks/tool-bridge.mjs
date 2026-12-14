// The agent CLI's tool server for Dranops, over standard input and output: it
// lists the tools by itself, and passes each call to the desktop app over the
// app's endpoint (a named pipe on Windows, a Unix socket elsewhere).
// Usage: node tool-bridge.mjs <endpoint> <tools-file> [instance-id].
// With the app closed, a call answers that Dranops is not running, at once.
import { readFileSync } from 'node:fs';
import net from 'node:net';

const [endpoint, toolsFile, instanceArg] = process.argv.slice(2);
const instance = instanceArg ?? process.env.DRANOPS_INSTANCE;
const timeoutMs = Number(process.env.DRANOPS_TOOL_TIMEOUT_MS) || 60_000;

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const result = (id, value) => send({ jsonrpc: '2.0', id, result: value });
const error = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
const toolError = (id, text) => result(id, { content: [{ type: 'text', text }], isError: true });

/** Calls waiting for the app: id → their timer. */
const waiting = new Map();
/** Calls not answered yet, the connection included. */
let open = 0;
/** The session closed the input: leave once every call is answered. */
let ending = false;
const leaveIfDone = () => {
  if (ending && open === 0) process.exit(0);
};
let socket;
let buffer = '';

/** Each waiting call's way to say it was settled. */
const settled = new Map();

function settle(id) {
  const timer = waiting.get(id);
  if (timer === undefined) return false;
  clearTimeout(timer);
  waiting.delete(id);
  settled.get(id)?.();
  settled.delete(id);
  return true;
}

function fromApp(chunk) {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    try {
      const message = JSON.parse(line);
      if (settle(message.id)) send(message);
    } catch {
      // Not a line of the protocol: nothing to pass on.
    }
  }
}

/** The connection to the app, opened at the first call and again after it closed. */
function connected() {
  if (socket && !socket.destroyed) return Promise.resolve(socket);
  return new Promise((resolve) => {
    const next = net.connect(endpoint);
    next.setEncoding('utf8');
    next.once('connect', () => {
      socket = next;
      buffer = '';
      next.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'dranops/hello', params: { instance, pid: process.pid } })}\n`,
      );
      resolve(next);
    });
    next.once('error', () => resolve(undefined));
    next.on('data', fromApp);
    next.on('close', () => {
      for (const id of [...waiting.keys()]) {
        if (settle(id)) toolError(id, 'Dranops closed the connection before answering; try again.');
      }
    });
  });
}

async function call(message) {
  open += 1;
  try {
    await answerCall(message);
  } finally {
    open -= 1;
    leaveIfDone();
  }
}

async function answerCall(message) {
  const app = await connected();
  if (!app) {
    toolError(
      message.id,
      'Dranops is not running: the user has to open the Dranops desktop app for this tool to work.',
    );
    return;
  }
  // Settled by the app's answer, the timeout or the connection closing.
  await new Promise((resolve) => {
    waiting.set(
      message.id,
      setTimeout(() => {
        if (settle(message.id)) {
          toolError(
            message.id,
            `Dranops did not answer within ${String(timeoutMs / 1000)} s; try again later.`,
          );
        }
      }, timeoutMs),
    );
    settled.set(message.id, resolve);
    app.write(`${JSON.stringify(message)}\n`);
  });
}

function tools() {
  const list = JSON.parse(readFileSync(toolsFile, 'utf8'));
  return list.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

function handle(message) {
  // Notifications ask for no answer.
  if (message.id === undefined || message.id === null) return;
  switch (message.method) {
    case 'initialize':
      result(message.id, {
        protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'dranops', version: '1' },
      });
      return;
    case 'ping':
      result(message.id, {});
      return;
    case 'tools/list':
      try {
        result(message.id, { tools: tools() });
      } catch {
        error(message.id, -32603, `Dranops' tool list cannot be read at ${toolsFile}.`);
      }
      return;
    case 'tools/call':
      void call(message);
      return;
    default:
      error(message.id, -32601, `Dranops' tool server has no method ${String(message.method)}.`);
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
  let i;
  while ((i = input.indexOf('\n')) >= 0) {
    const line = input.slice(0, i).trim();
    input = input.slice(i + 1);
    if (line === '') continue;
    try {
      handle(JSON.parse(line));
    } catch {
      error(null, -32700, 'A line that is not JSON.');
    }
  }
});
// The session closed the input: answer what was asked, then leave.
process.stdin.on('end', () => {
  ending = true;
  leaveIfDone();
});
