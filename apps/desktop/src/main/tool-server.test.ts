import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serveTools, type ToolServer } from './tool-server.js';

const bridge = createRequire(import.meta.url).resolve('@dranops/hooks/tool-bridge.mjs');

let dir: string;
let endpoint: string;
const running: ToolServer[] = [];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'dranops server '));
  endpoint =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\dranops-test-${randomBytes(6).toString('hex')}`
      : path.join(dir, 'tools.sock');
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  rmSync(dir, { recursive: true, force: true });
});

async function serve(answer: Parameters<typeof serveTools>[1]): Promise<ToolServer> {
  const result = await serveTools(endpoint, answer);
  if (!result.ok) throw new Error(result.reason);
  running.push(result.server);
  return result.server;
}

/** One call through the real bridge, as the agent CLI makes it. */
function callThroughBridge(name: string, args: object, instance: string): Promise<unknown> {
  const tools = path.join(dir, 'tools.json');
  writeFileSync(tools, '[]');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bridge, endpoint, tools, instance]);
    let out = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('timed out'));
    }, 10_000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      const end = out.indexOf('\n');
      if (end < 0) return;
      clearTimeout(timer);
      child.stdin.end();
      resolve(JSON.parse(out.slice(0, end)));
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name, arguments: args } })}\n`,
    );
  });
}

describe('serveTools', () => {
  it('answers a call from the bridge, knowing which instance it speaks for', async () => {
    const calls: unknown[] = [];
    await serve((name, args, caller) => {
      calls.push({ name, args, caller });
      return Promise.resolve({ text: 'WEB, API' });
    });
    expect(await callThroughBridge('list_projects', { project: 'WEB' }, 'inst-7')).toEqual({
      jsonrpc: '2.0',
      id: 5,
      result: { content: [{ type: 'text', text: 'WEB, API' }] },
    });
    expect(calls).toEqual([
      { name: 'list_projects', args: { project: 'WEB' }, caller: { instanceId: 'inst-7' } },
    ]);
  });

  it('turns a failure into an error answer the agent can read', async () => {
    await serve(() => Promise.reject(new Error('the store is locked')));
    expect(await callThroughBridge('list_projects', {}, 'inst-7')).toEqual({
      jsonrpc: '2.0',
      id: 5,
      result: {
        content: [{ type: 'text', text: 'Dranops failed: the store is locked' }],
        isError: true,
      },
    });
  });

  it('leaves an endpoint another Dranops app answers on, naming its process', async () => {
    await serve(() => Promise.resolve({ text: '' }));
    expect(await serveTools(endpoint, () => Promise.resolve({ text: '' }))).toEqual({
      ok: false,
      reason: `Another Dranops app (process ${String(process.pid)}) serves the tools of this data folder.`,
    });
  });

  it('says so when another program holds the endpoint', async () => {
    // Something that accepts connections and never answers as Dranops.
    const other = net.createServer((socket) => {
      socket.on('data', () => socket.write('hello\n'));
    });
    await new Promise<void>((resolve) => other.listen(endpoint, resolve));
    try {
      expect(await serveTools(endpoint, () => Promise.resolve({ text: '' }))).toEqual({
        ok: false,
        reason: `Another program holds ${endpoint}: agents cannot reach Dranops' tools.`,
      });
    } finally {
      await new Promise((resolve) => other.close(resolve));
    }
  });

  it.skipIf(process.platform === 'win32')(
    'takes over a socket file left by an app that ended',
    async () => {
      // What an app that crashed leaves: a file where the socket was, nobody behind it.
      writeFileSync(endpoint, '');
      await serve(() => Promise.resolve({ text: 'here' }));
      expect(await callThroughBridge('list_projects', {}, 'inst-1')).toMatchObject({
        result: { content: [{ text: 'here' }] },
      });
    },
  );
});
