import { describe, expect, it } from 'vitest';

import type { WorkspaceView } from '../shared/contract.js';
import { folderName, staleTerminals, terminalsOf } from './workspace-state.js';

const view = (sessionRunning: boolean, shells: string[] = []): WorkspaceView => ({
  instances: {
    a: {
      session: { terminalId: 'session-a', running: sessionRunning, ready: true },
      shells: shells.map((id) => ({ id, terminalId: `shell-${id}`, cwd: '/w', running: true })),
      active: 'session',
    },
  },
  launches: [{ instanceId: 'b', terminalId: 'session-b', running: false, label: '', choice: {} }],
});

describe('workspace state', () => {
  it('lists every terminal with whether it runs', () => {
    expect([...terminalsOf(view(true, ['s1']))]).toEqual([
      ['session-a', true],
      ['shell-s1', true],
      ['session-b', false],
    ]);
    expect(terminalsOf(undefined).size).toBe(0);
  });

  it('drops the screens of closed terminals and of sessions started again', () => {
    expect(staleTerminals(undefined, view(true))).toEqual([]);
    expect(staleTerminals(view(true, ['s1']), view(true))).toEqual(['shell-s1']);
    expect(staleTerminals(view(false), view(true))).toEqual(['session-a']);
    expect(staleTerminals(view(true), view(false))).toEqual([]);
  });

  it('names a shell tab after its folder', () => {
    expect(folderName('C:\\work\\api\\src')).toBe('src');
    expect(folderName('/home/user/api/')).toBe('api');
    expect(folderName('C:\\')).toBe('C:');
    expect(folderName('/')).toBe('/');
  });
});
