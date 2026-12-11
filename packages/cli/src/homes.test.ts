import { HOST, wsl, type ProcessTable } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { agentHomes, type WslAccess } from './homes.js';

const table: ProcessTable = { check: (refs) => Promise.resolve(refs.map(() => true)) };
const host = { environment: HOST, dir: 'C:\\Users\\user\\.claude', processes: table };

describe('agentHomes', () => {
  it('adds one folder per running distribution, through its UNC path', async () => {
    let running = ['Ubuntu'];
    let homeCalls = 0;
    const access: WslAccess = {
      running: () => Promise.resolve(running),
      home: () => {
        homeCalls++;
        return Promise.resolve('/home/user');
      },
      processes: () => table,
    };
    const homes = agentHomes(host, access);
    expect((await homes()).map((h) => [h.environment, h.dir])).toEqual([
      [HOST, 'C:\\Users\\user\\.claude'],
      [wsl('Ubuntu'), '\\\\wsl.localhost\\Ubuntu\\home\\user\\.claude'],
    ]);
    await homes();
    expect(homeCalls).toBe(1);
    running = [];
    expect(await homes()).toEqual([host]);
  });

  it('skips a distribution whose home cannot be read, and works without WSL', async () => {
    const access: WslAccess = {
      running: () => Promise.resolve(['Broken']),
      home: () => Promise.resolve(undefined),
      processes: () => table,
    };
    expect(await agentHomes(host, access)()).toEqual([host]);
    expect(await agentHomes(host, undefined)()).toEqual([host]);
  });
});
