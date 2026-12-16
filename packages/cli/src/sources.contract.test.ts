// The contract every remote ticket source passes (docs/plan/v12.md, design
// notes): the same expectations, each source fed fabricated answers in its own
// shape.

import { describe, expect, it } from 'vitest';

import {
  CLOSED_ISSUE_LIMIT,
  GH_ISSUE_FIELDS,
  GH_PULL_FIELDS,
  OPEN_ISSUE_LIMIT,
  PULL_LIMIT,
  projectsSpec,
  ticketsSpec,
  ticketSyncsSpec,
  type Project,
  type Ticket,
  type TicketSource,
} from '@dranops/core';

import { githubSource, sourceOf, trackerSource } from './sources.js';
import { testContext, type TestContext } from './testing.js';

const REPO = 'example-owner/web-shop';

/** One item the source holds: an id it gives, a title, open or done. */
interface Item {
  readonly n: number;
  readonly title: string;
  readonly done: boolean;
}

interface Fixture {
  readonly name: string;
  readonly project: Project;
  /** The Dranops id of an item. */
  readonly id: (n: number) => string;
  /** A context whose source holds these items, or fails to be read. */
  readonly context: (items: readonly Item[] | Error) => TestContext;
  readonly source: (ctx: TestContext) => TicketSource;
}

const base = {
  id: 'p1',
  key: 'WEB',
  name: 'web-shop',
  environment: { kind: 'host' },
  path: '/work/web-shop',
  createdAt: '2025-01-01T00:00:00Z',
} as const;

const issueArgs = (state: string, limit: number) =>
  `issue list --repo ${REPO} --state ${state} --limit ${String(limit)} --json ${GH_ISSUE_FIELDS}`;

const github: Fixture = {
  name: 'GitHub',
  project: { ...base, github: { repo: REPO, key: 'GH' } },
  id: (n) => `GH-${String(n)}`,
  context: (items) => {
    const issue = (i: Item) => ({
      number: i.n,
      title: i.title,
      body: '',
      state: i.done ? 'CLOSED' : 'OPEN',
      labels: [],
      assignees: [],
      milestone: null,
      url: `https://github.com/${REPO}/issues/${String(i.n)}`,
      createdAt: '2025-12-01T00:00:00Z',
      updatedAt: '2025-12-02T00:00:00Z',
    });
    const list = (done: boolean) =>
      items instanceof Error
        ? { error: items.message }
        : JSON.stringify(items.filter((i) => i.done === done).map(issue));
    return testContext({
      gh: {
        [issueArgs('open', OPEN_ISSUE_LIMIT)]: list(false),
        [issueArgs('closed', CLOSED_ISSUE_LIMIT)]: list(true),
        [`pr list --repo ${REPO} --state all --limit ${String(PULL_LIMIT)} --json ${GH_PULL_FIELDS}`]:
          '[]',
      },
    });
  },
  source: (ctx) => githubSource(ctx, github.project),
};

const reply = (items: readonly Item[] | Error, id: (i: Item) => string) =>
  items instanceof Error
    ? items
    : JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: JSON.stringify(
          items.map((i) => ({
            id: id(i),
            title: i.title,
            description: '',
            done: i.done,
            labels: [],
            assignees: [],
            url: `https://tracker.example.com/${id(i)}`,
            createdAt: `2025-12-${String(i.n).padStart(2, '0')}T00:00:00Z`,
            updatedAt: '2025-12-20T00:00:00Z',
          })),
        ),
      });

const linear: Fixture = {
  name: 'Linear',
  project: { ...base, tracker: { service: 'linear', scope: 'SHOP', key: 'SHOP' } },
  id: (n) => `SHOP-${String(n)}`,
  context: (items) =>
    testContext({ trackers: { linear: reply(items, (i) => `SHOP-${String(i.n)}`) } }),
  source: (ctx) => trackerSource(ctx, linear.project),
};

// Asana tasks are numbered by creation; the fixture's items are created in order of n.
const asana: Fixture = {
  name: 'Asana',
  project: { ...base, tracker: { service: 'asana', scope: 'Web shop', key: 'TASK' } },
  id: (n) => `TASK-${String(n)}`,
  context: (items) =>
    testContext({ trackers: { asana: reply(items, (i) => `11000000000000${String(i.n)}`) } }),
  source: (ctx) => trackerSource(ctx, asana.project),
};

/** A context on the same store as another, its source answering anew. */
function next(fixture: Fixture, from: TestContext, items: readonly Item[] | Error): TestContext {
  const ctx = fixture.context(items);
  ctx.store.files.clear();
  for (const [name, text] of from.store.files) ctx.store.files.set(name, text);
  return ctx;
}

/** The order of a list is not part of the contract: by id. */
const byId = (tickets: readonly Ticket[]): Ticket[] =>
  [...tickets].sort((a, b) => a.ref.id.localeCompare(b.ref.id));

async function stored(ctx: TestContext): Promise<Ticket[]> {
  const all = await ctx.store.load(ticketsSpec);
  if (!all.ok) throw new Error(all.error);
  return all.value;
}

const FIRST: Item[] = [
  { n: 1, title: 'First', done: false },
  { n: 2, title: 'Second', done: true },
];

describe.each([github, linear, asana])('the $name ticket source', (fixture) => {
  async function synced(items: readonly Item[] = FIRST): Promise<TestContext> {
    const ctx = fixture.context(items);
    await ctx.store.update(projectsSpec, () => [fixture.project]);
    const report = await fixture.source(ctx).sync?.();
    expect(report?.ok).toBe(true);
    return ctx;
  }

  it('holds nothing before a sync, and reads nothing on its own', async () => {
    const ctx = fixture.context(FIRST);
    const listed = await fixture.source(ctx).list();
    expect(listed).toEqual({ ok: true, value: [] });
    expect(ctx.ghCalls).toEqual([]);
    expect(ctx.trackerCalls).toEqual([]);
  });

  it('stores what a sync reads, open and done, and finds each ticket by its id', async () => {
    const ctx = await synced();
    const source = fixture.source(ctx);
    const listed = await source.list();
    expect(listed.ok && byId(listed.value).map((t) => [t.ref.id, t.state, t.title])).toEqual([
      [fixture.id(1), 'open', 'First'],
      [fixture.id(2), 'closed', 'Second'],
    ]);
    const found = await source.get(fixture.id(1).toLowerCase());
    expect(found.ok && found.value?.projectIds).toEqual(['p1']);
    expect(found.ok && found.value?.url).toBeDefined();
    const syncs = await ctx.store.load(ticketSyncsSpec);
    expect(syncs.ok && syncs.value[0]?.syncedAt).toBeDefined();
  });

  it('finds its source by the ticket id', async () => {
    const ctx = await synced();
    expect(sourceOf(ctx, [fixture.project], fixture.id(1)).kind).not.toBe('local');
    expect(sourceOf(ctx, [fixture.project], 'APP-1').kind).toBe('local');
  });

  it('closes an open ticket no longer read, takes changes, and keeps added projects', async () => {
    const first = await synced();
    await first.store.update(ticketsSpec, (all) =>
      all.map((t) =>
        t.ref.id === fixture.id(2) ? { ...t, projectIds: [...t.projectIds, 'p2'] } : t,
      ),
    );
    const ctx = next(fixture, first, [
      { n: 2, title: 'Second, renamed', done: true },
      { n: 3, title: 'Third', done: false },
    ]);
    expect((await fixture.source(ctx).sync?.())?.ok).toBe(true);
    const all = byId(await stored(ctx));
    expect(all.map((t) => [t.ref.id, t.state, t.title, t.projectIds.join(',')])).toEqual([
      [fixture.id(1), 'closed', 'First', 'p1'],
      [fixture.id(2), 'closed', 'Second, renamed', 'p1,p2'],
      [fixture.id(3), 'open', 'Third', 'p1'],
    ]);
  });

  it('keeps what it had when a read fails, and records why', async () => {
    const first = await synced();
    const before = await stored(first);
    const ctx = next(fixture, first, new Error('the service cannot be reached'));
    const report = await fixture.source(ctx).sync?.();
    expect(report?.ok).toBe(false);
    expect(await stored(ctx)).toEqual(before);
    const syncs = await ctx.store.load(ticketSyncsSpec);
    expect(syncs.ok && syncs.value[0]?.failure?.reason).toContain('cannot be reached');
    expect(syncs.ok && syncs.value[0]?.syncedAt).toBeDefined();
  });

  it("leaves other sources' tickets alone", async () => {
    const ctx = fixture.context(FIRST);
    const local: Ticket = {
      ref: { source: 'local', id: 'WEB-1' },
      title: 'Local',
      body: '',
      state: 'open',
      projectIds: ['p1'],
      createdAt: 'a',
      updatedAt: 'a',
    };
    await ctx.store.update(ticketsSpec, () => [local]);
    await fixture.source(ctx).sync?.();
    expect((await stored(ctx))[0]).toEqual(local);
  });
});
