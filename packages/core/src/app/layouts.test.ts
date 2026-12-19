import { describe, expect, it } from 'vitest';

import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import { decodeCollection, encodeCollection } from '../store/collection.js';
import { layoutsSpec } from '../store/collections.js';
import {
  addShell,
  closeShell,
  emptyLayout,
  instancePane,
  layoutOf,
  layoutTree,
  placedPanes,
  placeTerminal,
  resizeLayout,
  sessionClosed,
  sessionOpened,
  setActive,
  shellMoved,
  shellTail,
  TABS_PANE,
  TAIL_CHARS,
  toRestore,
  unplaceTerminal,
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

  it('places shells and other instances beside the tabs, in a tree; a placed shell is not a tab', () => {
    let layout = addShell(addShell(emptyLayout('i1'), shell('a')), shell('b'));
    expect(layoutTree(layout)).toEqual({ kind: 'pane', id: TABS_PANE });
    layout = placeTerminal(layout, 'b', TABS_PANE, 'right');
    // The shell shown was placed: the tabs show the session.
    expect(layout.active).toBe('session');
    layout = placeTerminal(layout, instancePane('i2'), 'b', 'bottom');
    expect(placedPanes(layout)).toEqual(['b', instancePane('i2')]);
    expect(layout.tree).toMatchObject({
      axis: 'row',
      children: [{ id: TABS_PANE }, { axis: 'column' }],
    });
    expect(setActive(layout, 'b').active).toBe('session');
    expect(setActive(layout, 'a').active).toBe('a');
  });

  it('refuses to place what is not there: the tabs, an unknown shell, the instance itself, a missing target', () => {
    const layout = addShell(emptyLayout('i1'), shell('a'));
    expect(placeTerminal(layout, TABS_PANE, TABS_PANE, 'right')).toBe(layout);
    expect(placeTerminal(layout, 'nope', TABS_PANE, 'right')).toBe(layout);
    expect(placeTerminal(layout, instancePane('i1'), TABS_PANE, 'right')).toBe(layout);
    expect(placeTerminal(layout, 'a', 'b', 'right')).toBe(layout);
  });

  it('puts a terminal back among the tabs, and forgets the tree when only the tabs are left', () => {
    let layout = addShell(addShell(emptyLayout('i1'), shell('a')), shell('b'));
    layout = placeTerminal(placeTerminal(layout, 'a', TABS_PANE, 'right'), 'b', 'a', 'bottom');
    layout = unplaceTerminal(layout, 'a');
    expect(placedPanes(layout)).toEqual(['b']);
    layout = unplaceTerminal(layout, 'b');
    expect(layout.tree).toBeUndefined();
    expect(unplaceTerminal(layout, TABS_PANE)).toBe(layout);
  });

  it('takes a closed shell out of the tree', () => {
    let layout = addShell(addShell(emptyLayout('i1'), shell('a')), shell('b'));
    layout = placeTerminal(layout, 'a', TABS_PANE, 'right');
    layout = closeShell(layout, 'a');
    expect(layout.tree).toBeUndefined();
    expect(layout.active).toBe('b');
  });

  it('moves a handle of the tree', () => {
    let layout = addShell(emptyLayout('i1'), shell('a'));
    layout = placeTerminal(layout, 'a', TABS_PANE, 'right');
    layout = resizeLayout(layout, [], 0, 0.2);
    expect(layout.tree).toMatchObject({ sizes: [0.7, 0.30000000000000004] });
    const plain = emptyLayout('i1');
    expect(resizeLayout(plain, [], 0, 0.2)).toBe(plain);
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

  it('after a restart: drops the panes of instances that are gone', () => {
    const layout = placeTerminal(
      placeTerminal(emptyLayout('held'), instancePane('gone'), TABS_PANE, 'right'),
      instancePane('other'),
      TABS_PANE,
      'bottom',
    );
    const plan = toRestore([instance('held'), instance('other')], [layout], new Set());
    expect(placedPanes(plan.layouts[0] ?? emptyLayout('x'))).toEqual([instancePane('other')]);
  });

  it('reads a shell pinned beside the session, as stored before the tree', () => {
    const stored = JSON.stringify({
      version: 2,
      items: [
        {
          instanceId: 'i1',
          shells: [{ id: 'a', cwd: 'C:\\work', environment: HOST }],
          active: 'session',
          pinned: 'a',
          sessionOpen: false,
        },
      ],
    });
    const read = decodeCollection(layoutsSpec, stored);
    expect(read.ok && read.value[0]).toMatchObject({
      tree: { kind: 'split', axis: 'row', children: [{ id: TABS_PANE }, { id: 'a' }] },
    });
    expect(read.ok && read.value[0] && 'pinned' in read.value[0]).toBe(false);
  });

  it('refuses a stored tree without the tabs', () => {
    const stored = JSON.stringify({
      version: 3,
      items: [
        {
          instanceId: 'i1',
          shells: [],
          active: 'session',
          sessionOpen: false,
          tree: { kind: 'pane', id: 'a' },
        },
      ],
    });
    expect(decodeCollection(layoutsSpec, stored).ok).toBe(false);
  });

  it('is stored and read back, a WSL shell included', () => {
    const layout = placeTerminal(
      addShell(emptyLayout('i1'), { id: 'a', cwd: '/home/user/api', environment: wsl('Ubuntu') }),
      'a',
      TABS_PANE,
      'right',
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
