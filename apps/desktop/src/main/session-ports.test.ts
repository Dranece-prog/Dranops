import { HOST, wsl } from '@dranops/core';
import type { SideTable } from '@dranops/node';
import { describe, expect, it } from 'vitest';

import { servedPorts } from './session-ports.js';

// A session's process, a shell it started for a background task, and the
// server that shell runs; another process listens on a port of its own.
const WINDOWS: SideTable = {
  listening: [
    { port: 5173, pid: 30 },
    { port: 5432, pid: 90 },
  ],
  processes: [
    { pid: 10, ppid: 1, name: 'agent.exe' },
    { pid: 20, ppid: 10, name: 'bash.exe' },
    { pid: 30, ppid: 20, name: 'node.exe' },
    { pid: 90, ppid: 1, name: 'postgres.exe' },
  ],
};

const UBUNTU: SideTable = {
  listening: [{ port: 8000, pid: 210 }],
  processes: [
    { pid: 200, ppid: 1, name: 'agent' },
    { pid: 210, ppid: 200, name: 'python3' },
  ],
};

describe('servedPorts', () => {
  it("finds the ports of a session's process tree, on its side, that answer from Windows", async () => {
    const asked: string[] = [];
    const ports = await servedPorts(
      [
        { sessionId: 's-win', environment: HOST, pids: [10] },
        { sessionId: 's-wsl', environment: wsl('Ubuntu-22.04'), pids: [200] },
        { sessionId: 's-other', environment: HOST, pids: [99] },
      ],
      {
        table: (side) => {
          asked.push(side);
          return Promise.resolve(side === 'host' ? WINDOWS : UBUNTU);
        },
        probe: () => Promise.resolve('open'),
      },
    );
    expect(ports).toEqual(
      new Map([
        ['s-win', [5173]],
        ['s-wsl', [8000]],
      ]),
    );
    // One reading per side, however many sessions it holds.
    expect(asked.sort()).toEqual(['host', 'wsl:Ubuntu-22.04']);
  });

  it('leaves out a port that does not answer, and a side it cannot read', async () => {
    const ports = await servedPorts(
      [
        { sessionId: 's-win', environment: HOST, pids: [10] },
        { sessionId: 's-wsl', environment: wsl('Ubuntu-22.04'), pids: [200] },
      ],
      {
        table: (side) =>
          side === 'host' ? Promise.resolve(WINDOWS) : Promise.reject(new Error('stopped')),
        probe: () => Promise.resolve('closed'),
      },
    );
    expect(ports).toEqual(new Map());
  });

  it('reads nothing when no session runs a background task', async () => {
    let read = false;
    await servedPorts([], {
      table: () => {
        read = true;
        return Promise.resolve(WINDOWS);
      },
      probe: () => Promise.resolve('open'),
    });
    expect(read).toBe(false);
  });
});
