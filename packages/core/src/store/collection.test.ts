import { describe, expect, it } from 'vitest';

import { HOST, wsl } from '../domain/environment.js';
import type { Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import { decodeCollection, encodeCollection, type CollectionSpec } from './collection.js';
import {
  cardsSpec,
  instancesSpec,
  notesSpec,
  projectsSpec,
  settingsSpec,
  ticketsSpec,
  ticketSyncsSpec,
} from './collections.js';

const project: Project = {
  id: 'p1',
  key: 'APP',
  name: 'project-a',
  environment: HOST,
  path: 'C:\\work\\project-a',
  createdAt: '2026-01-01T00:00:00.000Z',
};

// A fabricated history: v1 stored `title`, v2 renamed it to `name`, v3 added `tags`.
interface Item {
  name: string;
  tags: string[];
}
const evolving: CollectionSpec<Item> = {
  name: 'items',
  version: 3,
  migrations: {
    1: (items) =>
      items.map((i) => {
        const { title, ...rest } = i as { title: string };
        return { ...rest, name: title };
      }),
    2: (items) => items.map((i) => ({ ...(i as object), tags: [] })),
  },
  validate: (v) =>
    typeof (v as Item).name === 'string'
      ? { ok: true, value: v as Item }
      : { ok: false, error: 'name missing' },
};

describe('collection codec', () => {
  it('round-trips projects', () => {
    const text = encodeCollection(projectsSpec, [project]);
    expect(decodeCollection(projectsSpec, text)).toEqual({ ok: true, value: [project] });
  });

  it('migrates through every version in order', () => {
    const v1 = JSON.stringify({ version: 1, items: [{ title: 'a' }] });
    expect(decodeCollection(evolving, v1)).toEqual({ ok: true, value: [{ name: 'a', tags: [] }] });
  });

  it('refuses a file written by a newer build', () => {
    const result = decodeCollection(projectsSpec, JSON.stringify({ version: 99, items: [] }));
    expect(result).toEqual({
      ok: false,
      error: 'projects: written by a newer Dranops (format 99, this build reads up to 3)',
    });
  });

  it('refuses a missing migration step', () => {
    const spec = { ...evolving, migrations: { 2: evolving.migrations[2] ?? ((i) => i) } };
    expect(decodeCollection(spec, JSON.stringify({ version: 1, items: [] }))).toEqual({
      ok: false,
      error: 'items: no migration from format 1',
    });
  });

  it.each([
    ['{', 'projects: not valid JSON'],
    ['[]', 'projects: expected an object with "version" and "items"'],
  ])('refuses malformed text %j', (text, error) => {
    expect(decodeCollection(projectsSpec, text)).toEqual({ ok: false, error });
  });

  it('names the invalid item and field', () => {
    const bad = { ...project, key: 'lower' };
    const result = decodeCollection(projectsSpec, encodeCollection(projectsSpec, [project, bad]));
    expect(result).toEqual({ ok: false, error: 'projects: item 1: key: expected /^[A-Z]{2,10}$/' });
  });

  it('accepts a WSL project and refuses an unknown environment', () => {
    const inWsl = { ...project, environment: wsl('Ubuntu') };
    expect(decodeCollection(projectsSpec, encodeCollection(projectsSpec, [inWsl])).ok).toBe(true);
    const unknown = { ...project, environment: { kind: 'mars' } };
    expect(
      decodeCollection(projectsSpec, JSON.stringify({ version: 1, items: [unknown] })),
    ).toEqual({
      ok: false,
      error: 'projects: item 0: environment: expected an environment',
    });
  });

  it('requires at least one project on a ticket', () => {
    const t = {
      ref: { source: 'local', id: 'APP-1' },
      title: 'x',
      body: '',
      state: 'open',
      projectIds: [],
      createdAt: 'a',
      updatedAt: 'a',
    };
    expect(decodeCollection(ticketsSpec, JSON.stringify({ version: 1, items: [t] }))).toEqual({
      ok: false,
      error: 'tickets: item 0: projectIds: expected at least one element',
    });
  });
});

describe('format 2 of projects, tickets and instances', () => {
  const local: Ticket = {
    ref: { source: 'local', id: 'APP-1' },
    title: 'x',
    body: '',
    state: 'open',
    projectIds: ['p1'],
    createdAt: 'a',
    updatedAt: 'a',
  };

  it('reads what format 1 stored, unchanged', () => {
    const tickets = JSON.stringify({ version: 1, items: [local] });
    expect(decodeCollection(ticketsSpec, tickets)).toEqual({ ok: true, value: [local] });
    const projects = JSON.stringify({ version: 1, items: [project] });
    expect(decodeCollection(projectsSpec, projects)).toEqual({ ok: true, value: [project] });
  });

  it('keeps a GitHub issue with what its source tells, and a linked project', () => {
    const issue: Ticket = {
      ...local,
      ref: { source: 'github', id: 'EXR-12' },
      labels: ['bug'],
      assignees: ['user-a'],
      milestone: 'Cycle 4',
      url: 'https://github.com/example-owner/example-repo/issues/12',
    };
    expect(decodeCollection(ticketsSpec, encodeCollection(ticketsSpec, [issue]))).toEqual({
      ok: true,
      value: [issue],
    });
    const linked = { ...project, github: { repo: 'example-owner/example-repo', key: 'EXR' } };
    expect(decodeCollection(projectsSpec, encodeCollection(projectsSpec, [linked]))).toEqual({
      ok: true,
      value: [linked],
    });
  });

  it('keeps a Linear or Asana ticket with its id in the service, and a tracked project', () => {
    const task: Ticket = {
      ...local,
      ref: { source: 'asana', id: 'WEB-3' },
      url: 'https://asana.example.com/task/1100000000000003',
      externalId: '1100000000000003',
    };
    expect(decodeCollection(ticketsSpec, encodeCollection(ticketsSpec, [task]))).toEqual({
      ok: true,
      value: [task],
    });
    const tracked: Project = {
      ...project,
      tracker: { service: 'asana', scope: 'Web shop', key: 'WEB' },
    };
    expect(decodeCollection(projectsSpec, encodeCollection(projectsSpec, [tracked]))).toEqual({
      ok: true,
      value: [tracked],
    });
    const unknown = { ...project, tracker: { service: 'other', scope: 'x', key: 'WEB' } };
    const written = JSON.stringify({ version: 3, items: [unknown] });
    expect(decodeCollection(projectsSpec, written).ok).toBe(false);
  });

  it('keeps which service a sync record is about', () => {
    const sync = { projectId: 'p1', syncedAt: 'a', source: 'linear' as const };
    expect(decodeCollection(ticketSyncsSpec, encodeCollection(ticketSyncsSpec, [sync]))).toEqual({
      ok: true,
      value: [sync],
    });
  });

  it('is refused by a build that only reads format 1', () => {
    const older = { ...ticketsSpec, version: 1 };
    expect(decodeCollection(older, encodeCollection(ticketsSpec, [local]))).toMatchObject({
      ok: false,
      error: expect.stringContaining('written by a newer Dranops') as string,
    });
  });
});

describe('instances collection', () => {
  const stored = {
    id: 'i1',
    projectIds: [],
    sessionIds: ['00000000-0000-4000-8000-000000000001'],
    environment: { kind: 'wsl', distro: 'Ubuntu' },
    cwd: '/home/user/app',
    state: 'sleeping',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
  };

  it('reads an instance on a GitHub ticket', () => {
    const onIssue = { ...stored, ticket: { source: 'github', id: 'EXR-12' } };
    const text = JSON.stringify({ version: 2, items: [onIssue] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [onIssue] });
  });

  it('reads an instance outside any project and without a ticket', () => {
    const text = JSON.stringify({ version: 1, items: [stored] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [stored] });
  });

  it('reads the role of an orchestrator, and refuses a role that does the work', () => {
    const orchestrator = { ...stored, role: 'orchestrator' };
    const text = JSON.stringify({ version: 3, items: [orchestrator] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [orchestrator] });
    const worker = JSON.stringify({ version: 3, items: [{ ...stored, role: 'specialist' }] });
    expect(decodeCollection(instancesSpec, worker)).toMatchObject({
      ok: false,
      error: expect.stringContaining('instances: item 0: role:') as string,
    });
  });

  it('reads a master with its feature: its name, tickets and children', () => {
    const master = {
      ...stored,
      role: 'master',
      feature: {
        name: 'Faster checkout',
        tickets: [{ source: 'local', id: 'SHOP-1' }],
        children: ['i2', 'i3'],
      },
    };
    const text = JSON.stringify({ version: 3, items: [master] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [master] });
    const unnamed = { ...master, feature: { ...master.feature, name: '' } };
    expect(
      decodeCollection(instancesSpec, JSON.stringify({ version: 3, items: [unnamed] })),
    ).toMatchObject({ ok: false });
  });

  it('reads a support session with its request', () => {
    const support = {
      ...stored,
      role: 'support',
      support: {
        channel: 'email',
        summary: 'Orders stay pending',
        ticket: 'HD-42',
        target: 'production',
        servers: ['app-1', 'deploy@db.example.com'],
        sshSide: { kind: 'wsl', distro: 'Ubuntu' },
      },
    };
    const text = JSON.stringify({ version: 4, items: [support] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [support] });
    const fax = { ...support, support: { ...support.support, channel: 'fax' } };
    expect(
      decodeCollection(instancesSpec, JSON.stringify({ version: 4, items: [fax] })),
    ).toMatchObject({ ok: false, error: expect.stringContaining('channel') as string });
  });

  it('reads the clone a support session works in', () => {
    const cloned = {
      ...stored,
      role: 'support',
      supportClone: '/home/user/.dranops/worktrees/support/1a2b3c4d',
    };
    const text = JSON.stringify({ version: 5, items: [cloned] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [cloned] });
    const older = { ...instancesSpec, version: 4 };
    expect(decodeCollection(older, text)).toMatchObject({ ok: false });
  });

  it('reads an instance adopted from a session started outside Dranops', () => {
    const adopted = { ...stored, adopted: true };
    const text = JSON.stringify({ version: 6, items: [adopted] });
    expect(decodeCollection(instancesSpec, text)).toEqual({ ok: true, value: [adopted] });
    const older = { ...instancesSpec, version: 5 };
    expect(decodeCollection(older, text)).toMatchObject({ ok: false });
    const wrong = JSON.stringify({ version: 6, items: [{ ...stored, adopted: 'yes' }] });
    expect(decodeCollection(instancesSpec, wrong)).toMatchObject({ ok: false });
  });

  it('is refused by a build that reads instances without support', () => {
    const older = { ...instancesSpec, version: 3 };
    expect(
      decodeCollection(
        older,
        encodeCollection(instancesSpec, [{ ...stored, role: 'support' } as unknown as Instance]),
      ),
    ).toMatchObject({ ok: false });
  });

  it('is refused by a build that reads instances without roles', () => {
    const older = { ...instancesSpec, version: 2 };
    expect(
      decodeCollection(
        older,
        encodeCollection(instancesSpec, [{ ...stored, role: 'master' } as unknown as Instance]),
      ),
    ).toMatchObject({ ok: false });
  });

  it('refuses an unknown state with its place', () => {
    const text = JSON.stringify({
      format: 'dranops/instances',
      version: 1,
      items: [{ ...stored, state: 'paused' }],
    });
    expect(decodeCollection(instancesSpec, text)).toMatchObject({
      ok: false,
      error: expect.stringContaining('instances: item 0: state:') as string,
    });
  });
});

describe('notes collection', () => {
  const note = {
    id: 'n1',
    createdAt: '2026-01-01T00:00:00.000Z',
    text: 'Rename the cart total.',
    author: 'agent',
    instanceId: 'child-1',
    ticket: 'SHOP-2',
  };

  it('reads a note sent to an instance, delivered or not', () => {
    const sent = { ...note, to: 'child-1', from: 'master-1' };
    const delivered = { ...sent, deliveredAt: '2026-01-01T00:01:00.000Z' };
    const text = JSON.stringify({ version: 2, items: [sent, delivered] });
    expect(decodeCollection(notesSpec, text)).toEqual({ ok: true, value: [sent, delivered] });
  });

  it('reads the notes written before', () => {
    const text = JSON.stringify({ version: 1, items: [note] });
    expect(decodeCollection(notesSpec, text)).toEqual({ ok: true, value: [note] });
  });
});

describe('cards collection', () => {
  const card = {
    id: 'c1',
    kind: 'command',
    state: 'waiting',
    createdAt: '2026-01-01T00:00:00.000Z',
    instanceId: 's1',
    reason: 'Read the worker log.',
    proposal: { server: 'app-1', command: 'tail -n 50 worker.log', class: 'read' },
  };

  it('reads a command proposed by a support session, and the cards stored before', () => {
    expect(decodeCollection(cardsSpec, JSON.stringify({ version: 2, items: [card] }))).toEqual({
      ok: true,
      value: [card],
    });
    const service = { ...card, kind: 'service', proposal: { name: 'api' } };
    expect(decodeCollection(cardsSpec, JSON.stringify({ version: 1, items: [service] })).ok).toBe(
      true,
    );
    const older = { ...cardsSpec, version: 1 };
    expect(decodeCollection(older, JSON.stringify({ version: 2, items: [card] })).ok).toBe(false);
  });
});

const SCHEME = {
  name: 'Harbour',
  background: '#101418',
  foreground: '#d8dee9',
  black: '#1c2127',
  red: '#d06a6a',
  green: '#8fbf7f',
  yellow: '#e0c080',
  blue: '#7aa2d6',
  purple: '#b48ead',
  cyan: '#7fc1c9',
  white: '#d8dee9',
  brightBlack: '#4c566a',
  brightRed: '#e08585',
  brightGreen: '#a3d18f',
  brightYellow: '#ebcb8b',
  brightBlue: '#8fb3e0',
  brightPurple: '#c49ec0',
  brightCyan: '#8fd0d8',
  brightWhite: '#eceff4',
};

describe('settings collection', () => {
  it('reads the template that support sessions are cloned from, and the settings before it', () => {
    const settings = {
      language: 'fr',
      supportTemplate: {
        path: '/home/user/support-kb',
        environment: { kind: 'wsl', distro: 'Ubuntu' },
        prepare: './prepare.sh',
      },
    };
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 2, items: [settings] })),
    ).toEqual({ ok: true, value: [settings] });
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 1, items: [{ language: 'en' }] })),
    ).toEqual({ ok: true, value: [{ language: 'en' }] });
    const noPath = { ...settings, supportTemplate: { environment: { kind: 'host' } } };
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 2, items: [noPath] })),
    ).toMatchObject({ ok: false });
  });

  it('reads the appearance and the welcome left behind', () => {
    const settings = {
      language: 'en',
      appearance: { theme: 'dark', sound: false, scheme: SCHEME },
      welcomeDismissed: true,
    };
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 4, items: [settings] })),
    ).toEqual({ ok: true, value: [settings] });
    const wrong = { language: 'en', appearance: { theme: 'pink' } };
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 4, items: [wrong] })),
    ).toMatchObject({ ok: false });
    const badColour = {
      language: 'en',
      appearance: { theme: 'light', scheme: { ...SCHEME, red: 'red' } },
    };
    expect(
      decodeCollection(settingsSpec, JSON.stringify({ version: 4, items: [badColour] })),
    ).toMatchObject({ ok: false });
  });
});
