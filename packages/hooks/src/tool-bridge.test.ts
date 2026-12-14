import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const bridge = fileURLToPath(new URL('../tool-bridge.mjs', import.meta.url));

let dir: string;
let endpoint: string;
let toolsFile: string;
const servers: net.Server[] = [];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops bridge '));
  endpoint =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\dranops-test-${randomBytes(6).toString('hex')}`
      : path.join(dir, 'tools.sock');
  toolsFile = path.join(dir, 'tools.json');
  writeFileSync(
    toolsFile,
    JSON.stringify([
      { name: 'list_projects', description: 'Lists.', inputSchema: { type: 'object' } },
    ]),
  );
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  rmSync(dir, { recursive: true, force: true });
});

type Message = Record<string, unknown>;

/** Runs the bridge, sends the lines, and gives the answers once `count` came back. */
function talk(lines: object[], count: number, env: NodeJS.ProcessEnv = {}): Promise<Message[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bridge, endpoint, toolsFile, 'inst-1'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    let out = '';
    const answers: Message[] = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timed out with ${JSON.stringify(answers)}`));
    }, 10_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      let i;
      while ((i = out.indexOf('\n')) >= 0) {
        answers.push(JSON.parse(out.slice(0, i)) as Message);
        out = out.slice(i + 1);
      }
      if (answers.length >= count) {
        clearTimeout(timer);
        child.stdin.end();
        // Answers may come in any order: a call waits for the app.
        resolve(answers.sort((a, b) => Number(a.id) - Number(b.id)));
      }
    });
    for (const line of lines) child.stdin.write(`${JSON.stringify(line)}\n`);
  });
}

const request = (id: number, method: string, params: object = {}) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});

/** A stand-in for the app: answers tools/call with the text it was given. */
function app(answer: (msg: Message) => object | undefined): Promise<Message[]> {
  const seen: Message[] = [];
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buffer.slice(0, i)) as Message;
          buffer = buffer.slice(i + 1);
          seen.push(msg);
          const reply = answer(msg);
          if (reply) socket.write(`${JSON.stringify(reply)}\n`);
        }
      });
    });
    servers.push(server);
    server.listen(endpoint, () => {
      resolve(seen);
    });
  });
}

describe('tool bridge', () => {
  it('lists the tools by itself, and says Dranops is not running when the app is closed', async () => {
    const [init, list, call, discover] = await talk(
      [
        request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} }),
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        request(2, 'tools/list'),
        request(3, 'tools/call', { name: 'list_projects', arguments: {} }),
        request(4, 'server/discover'),
      ],
      4,
    );
    expect(init).toMatchObject({
      id: 1,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
    });
    expect(list).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: {
        tools: [{ name: 'list_projects', description: 'Lists.', inputSchema: { type: 'object' } }],
      },
    });
    expect(call).toEqual({
      jsonrpc: '2.0',
      id: 3,
      result: {
        content: [
          {
            type: 'text',
            text: 'Dranops is not running: the user has to open the Dranops desktop app for this tool to work.',
          },
        ],
        isError: true,
      },
    });
    expect(discover).toMatchObject({ id: 4, error: { code: -32601 } });
  });

  it('passes a call to the app, after saying which instance it speaks for', async () => {
    const seen = await app((msg) =>
      msg.method === 'tools/call'
        ? { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'WEB, API' }] } }
        : undefined,
    );
    const [answer] = await talk(
      [request(7, 'tools/call', { name: 'list_projects', arguments: {} })],
      1,
    );
    expect(answer).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: { content: [{ type: 'text', text: 'WEB, API' }] },
    });
    expect(seen.map((m) => m.method)).toEqual(['dranops/hello', 'tools/call']);
    expect(seen[0]).toMatchObject({ params: { instance: 'inst-1' } });
  });

  it('answers a call the app leaves without an answer, after its time', async () => {
    await app(() => undefined);
    const [answer] = await talk(
      [request(8, 'tools/call', { name: 'list_projects', arguments: {} })],
      1,
      { DRANOPS_TOOL_TIMEOUT_MS: '300' },
    );
    expect(answer).toMatchObject({
      id: 8,
      result: {
        content: [{ type: 'text', text: 'Dranops did not answer within 0.3 s; try again later.' }],
        isError: true,
      },
    });
  });

  it('answers the calls it was given before its input closed', async () => {
    await app((msg) =>
      msg.method === 'tools/call'
        ? { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'late' }] } }
        : undefined,
    );
    const line = JSON.stringify(request(9, 'tools/call', { name: 'list_projects', arguments: {} }));
    const out = await new Promise<string>((resolve) => {
      const child = spawn(process.execPath, [bridge, endpoint, toolsFile, 'inst-1']);
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      child.on('close', () => {
        resolve(text);
      });
      // The input closes right after the call, before the app could answer.
      child.stdin.end(`${line}\n`);
    });
    expect(JSON.parse(out.trim())).toMatchObject({
      id: 9,
      result: { content: [{ type: 'text', text: 'late' }] },
    });
  });

  it('says so when the tool list is missing', async () => {
    rmSync(toolsFile);
    const [answer] = await talk([request(2, 'tools/list')], 1);
    expect(answer).toMatchObject({
      id: 2,
      error: { code: -32603, message: expect.stringContaining('tool list') as string },
    });
  });
});
