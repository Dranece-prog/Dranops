import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_MARK, AGENT_MARK_ENV } from '@dranops/core';

import { agentEnvironment, hookScript, markAgentStart, writeToolFiles } from './launch.js';

describe('markAgentStart', () => {
  it("marks where the agent's output starts, in a terminal of the desktop app only", async () => {
    const written: string[] = [];
    await markAgentStart({}, (text) => written.push(text), 0);
    expect(written).toEqual([]);
    await markAgentStart({ [AGENT_MARK_ENV]: '1' }, (text) => written.push(text), 0);
    expect(written).toEqual([AGENT_MARK]);
  });

  it('does not hand the request on to the agent', () => {
    expect(agentEnvironment({ [AGENT_MARK_ENV]: '1', PATH: 'p' })).toEqual({ PATH: 'p' });
  });
});

describe('hookScript', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("finds the hooks package's scripts", () => {
    vi.stubEnv('DRANOPS_HOOKS_DIR', '');
    const file = hookScript('session-event.mjs');
    expect(path.basename(file)).toBe('session-event.mjs');
    expect(existsSync(file)).toBe(true);
  });

  it('takes them beside a bundled command line when DRANOPS_HOOKS_DIR says where', () => {
    const folder = path.resolve('bundle', 'hooks');
    vi.stubEnv('DRANOPS_HOOKS_DIR', folder);
    expect(hookScript('status-line.mjs')).toBe(path.join(folder, 'status-line.mjs'));
  });
});

describe('writeToolFiles', () => {
  it('writes the tool list once and a configuration per instance that names the bridge', async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'dranops tools '));
    try {
      const file = await writeToolFiles(data, 'inst-1', {
        node: 'node',
        bridge: '/b/tool-bridge.mjs',
        endpoint: '/e/tools.sock',
        toolsFile: (f) => `seen:${f}`,
      });
      expect(file).toBe(path.join(data, 'tools', 'inst-1.json'));
      const config = JSON.parse(readFileSync(file, 'utf8')) as {
        mcpServers: { dranops: { args: string[] } };
      };
      expect(config.mcpServers.dranops.args).toEqual([
        '/b/tool-bridge.mjs',
        '/e/tools.sock',
        `seen:${path.join(data, 'tools.json')}`,
        'inst-1',
      ]);
      const tools = JSON.parse(readFileSync(path.join(data, 'tools.json'), 'utf8')) as {
        name: string;
      }[];
      expect(tools.map((t) => t.name)).toContain('propose_dispatch');
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  });
});
