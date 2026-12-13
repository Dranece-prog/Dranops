import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AGENT_MARK, AGENT_MARK_ENV } from '@dranops/core';

import { agentEnvironment, hookScript, markAgentStart } from './launch.js';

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
