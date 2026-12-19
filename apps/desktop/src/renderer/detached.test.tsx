import { describe, expect, it } from 'vitest';

import type { InstanceTerminals } from '../shared/contract.js';
import { detachedTarget, detachedTerminal, detachedView, VIEW_KEY } from './detached.js';

const terminals: InstanceTerminals = {
  session: { terminalId: 'session-i1', running: true, ready: true },
  shells: [
    { id: 'a', terminalId: 'shell-a', cwd: 'C:\\work\\api', running: true },
    { id: 'b', terminalId: 'shell-b', name: 'app-1', ssh: 'app-1', cwd: '~', running: false },
  ],
  active: 'session',
};

describe('detachedTarget', () => {
  it('reads what a window shows from its address, and nothing for the main window', () => {
    expect(detachedTarget('?detached=i1&pane=session')).toEqual({ key: 'i1', pane: 'session' });
    expect(detachedTarget('')).toBeUndefined();
    expect(detachedTarget('?detached=i1')).toBeUndefined();
  });
});

describe('detachedTerminal', () => {
  it('finds the session or the shell the window shows, with its name', () => {
    expect(detachedTerminal(terminals, 'session')).toEqual({
      terminalId: 'session-i1',
      running: true,
    });
    expect(detachedTerminal(terminals, 'a')).toEqual({
      terminalId: 'shell-a',
      running: true,
      name: 'api',
    });
    expect(detachedTerminal(terminals, 'b')).toEqual({
      terminalId: 'shell-b',
      running: false,
      name: 'app-1',
      ssh: 'app-1',
    });
  });

  it('finds nothing when the instance or the shell is gone', () => {
    expect(detachedTerminal(undefined, 'session')).toBeUndefined();
    expect(detachedTerminal(terminals, 'gone')).toBeUndefined();
    expect(detachedTerminal({ shells: [], active: 'session' }, 'session')).toBeUndefined();
  });
});

describe('detachedView', () => {
  it('names the journal and a ticket, and nothing for a terminal', () => {
    expect(detachedView({ key: VIEW_KEY, pane: 'journal' })).toEqual({ kind: 'journal' });
    expect(detachedView({ key: VIEW_KEY, pane: 'ticket:WEB-1' })).toEqual({
      kind: 'ticket',
      id: 'WEB-1',
    });
    expect(detachedView({ key: VIEW_KEY, pane: 'ticket:' })).toBeUndefined();
    expect(detachedView({ key: 'i1', pane: 'session' })).toBeUndefined();
  });
});
