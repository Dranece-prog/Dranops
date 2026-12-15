import { describe, expect, it } from 'vitest';

import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import { decodeCollection, encodeCollection } from '../store/collection.js';
import { layoutsSpec } from '../store/collections.js';
import {
  addShell,
  closeShell,
  emptyLayout,
  layoutOf,
  pinShell,
  sessionClosed,
  sessionOpened,
  setActive,
  shellMoved,
  shellTail,
  TAIL_CHARS,
  toRestore,
  withLayout,
  type TerminalLayout,
} from './layouts.js';

const shell = (id: string, cwd = 'C:\\work\\api') => ({ id, cwd, environment: HOST });

function instance(id: string, extra: Partial<Instance> = {}): Instance {
  return {
    id,
    projectIds: [],
    environment: HOST,
    cwd: 'C:\\work',
    sessionIds: [`s-${id}`],
    state: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

describe('terminal layouts', () => {
  it('starts with the session tab only', () => {
    expect(layoutOf([], 'i1')).toEqual(emptyLayout('i1'));
    expect(emptyLayout('i1')).toEqual({
      instanceId: 'i1',
      shells: [],
      active: 'session',
      sessionOpen: false,
    });
  });

  it('shows a new shell at once, and goes to a neighbour when the shown one closes', () => {
    let layout = addShell(emptyLayout('i1'), shell('a'));
    layout = addShell(layout, shell('b'));
    expect(layout.active).toBe('b');
    expect(layout.shells.map((s) => s.id)).toEqual(['a', 'b']);
    layout = closeShell(layout, 'b');
    expect(layout.active).toBe('a');
    layout = closeShell(layout, 'a');
    expect(layout.active).toBe('session');
    expect(closeShell(layout, 'nope')).toBe(layout);
  });

  it('pins one shell beside the session; closing it unpins it', () => {
    let layout = addShell(addShell(emptyLayout('i1'), shell('a')), shell('b'));
    layout = pinShell(layout, 'a');
    expect(layout).toMatchObject({ pinned: 'a', active: 'session' });
    layout = pinShell(layout, 'b');
    expect(layout.pinned).toBe('b');
    expect(pinShell(layout, 'nope')).toBe(layout);
    layout = closeShell(layout, 'b');
    expect(layout.pinned).toBeUndefined();
    layout = pinShell(pinShell(layout, 'a'), undefined);
    expect(layout.pinned).toBeUndefined();
  });

  it('shows only a tab that exists; a pinned shell is shown beside the session, not as a tab', () => {
    let layout = addShell(emptyLayout('i1'), shell('a'));
    expect(setActive(layout, 'nope')).toBe(layout);
    layout = setActive(layout, 'session');
    expect(layout.active).toBe('session');
    layout = pinShell(layout, 'a');
    expect(setActive(layout, 'a').active).toBe('session');
  });

  it("keeps each shell's folder and the end of its output, up to a size", () => {
    let layout = addShell(emptyLayout('i1'), shell('a'));
    layout = shellMoved(layout, 'a', 'C:\\work\\api\\src');
    expect(layout.shells[0]?.cwd).toBe('C:\\work\\api\\src');
    expect(shellMoved(layout, 'a', 'C:\\work\\api\\src')).toBe(layout);
    layout = shellTail(layout, 'a', 'x'.repeat(TAIL_CHARS + 10));
    expect(layout.shells[0]?.tail).toHaveLength(TAIL_CHARS);
  });

  it('replaces the layout of one instance and leaves the others', () => {
    const one = emptyLayout('i1');
    const two = sessionOpened(emptyLayout('i2'));
    const all = withLayout(withLayout([], one), two);
    expect(withLayout(all, sessionClosed(two))).toEqual([one, { ...two, sessionOpen: false }]);
  });

  it('after a restart: resumes the sessions the app held unless they still run, reopens shells of active instances', () => {
    const layouts: TerminalLayout[] = [
      { ...sessionOpened(addShell(emptyLayout('held'), shell('a'))) },
      { ...sessionOpened(emptyLayout('running-elsewhere')) },
      { ...addShell(emptyLayout('closed'), shell('b')) },
      { ...sessionOpened(addShell(emptyLayout('asleep'), shell('c'))) },
      { ...sessionOpened(emptyLayout('gone')) },
    ];
    const instances = [
      instance('held'),
      instance('running-elsewhere'),
      instance('closed'),
      instance('asleep', { state: 'sleeping' }),
    ];
    const running = new Set(['s-running-elsewhere']);
    expect(toRestore(instances, layouts, running)).toEqual({
      resume: ['held'],
      shells: [
        { instanceId: 'held', shell: shell('a') },
        { instanceId: 'closed', shell: shell('b') },
      ],
      // Layouts of forgotten instances are dropped.
      layouts: layouts.slice(0, 4),
    });
  });

  it('is stored and read back, a WSL shell included', () => {
    const layout = pinShell(
      addShell(emptyLayout('i1'), { id: 'a', cwd: '/home/user/api', environment: wsl('Ubuntu') }),
      'a',
    );
    const text = encodeCollection(layoutsSpec, [layout]);
    expect(decodeCollection(layoutsSpec, text)).toEqual({ ok: true, value: [layout] });
    expect(
      decodeCollection(layoutsSpec, '{"version":1,"items":[{"instanceId":"i1","shells":[]}]}').ok,
    ).toBe(false);
  });

  it('keeps the server of an SSH terminal, and reads layouts stored before SSH terminals', () => {
    const layout = addShell(emptyLayout('i1'), {
      id: 'a',
      name: 'app-1',
      ssh: 'app-1',
      cwd: '~',
      environment: HOST,
    });
    expect(decodeCollection(layoutsSpec, encodeCollection(layoutsSpec, [layout]))).toEqual({
      ok: true,
      value: [layout],
    });
    const before = { instanceId: 'i1', shells: [], active: 'session', sessionOpen: false };
    expect(decodeCollection(layoutsSpec, JSON.stringify({ version: 1, items: [before] }))).toEqual({
      ok: true,
      value: [before],
    });
    const older = { ...layoutsSpec, version: 1 };
    expect(decodeCollection(older, encodeCollection(layoutsSpec, [layout])).ok).toBe(false);
  });
});
