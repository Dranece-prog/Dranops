import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { CardView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { cardChoice, cardDraft, cardService, CardsStrip } from './cards.js';

const en = translator('en');
const noop = () => undefined;

const DISPATCH: CardView = {
  id: 'card-1',
  kind: 'dispatch',
  createdAt: '2026-01-01T10:00:00.000Z',
  from: 'API-1 · Rate limit the login endpoint',
  reason: 'The fix is ready for review.',
  proposal: { ticket: 'API-1', scope: 'review', add_projects: ['DOCS'] },
};

const AGENT: CardView = {
  id: 'card-2',
  kind: 'agent',
  createdAt: '2026-01-01T10:01:00.000Z',
  reason: 'Reviews keep asking for the same checks.',
  proposal: {
    name: 'api-reviewer',
    project: 'API',
    description: 'Reviews changes to the api.',
    prompt: 'You review.',
    tools: ['Read', 'Grep'],
  },
};

describe('CardsStrip', () => {
  it("shows each waiting card: its kind, who proposed it, why, what, and the user's choices", () => {
    const markup = renderToStaticMarkup(
      <CardsStrip cards={[DISPATCH, AGENT]} t={en} onReview={noop} onReject={noop} />,
    );
    expect(markup).toContain('Proposed by agents');
    expect(markup).toContain('<span class="badge" data-data="">2</span>');
    expect(markup).toContain('Start a session');
    expect(markup).toContain('API-1 · Rate limit the login endpoint');
    expect(markup).toContain('The fix is ready for review.');
    expect(markup).toContain('scope: review');
    expect(markup).toContain('add_projects: DOCS');
    expect(markup).toContain('New agent');
    expect(markup.match(/>Review<\/button>/g)).toHaveLength(2);
    expect(markup.match(/>Reject<\/button>/g)).toHaveLength(2);
  });

  it('is absent with no card', () => {
    expect(
      renderToStaticMarkup(<CardsStrip cards={[]} t={en} onReview={noop} onReject={noop} />),
    ).toBe('');
  });

  it('offers to sync for a sync card', () => {
    const markup = renderToStaticMarkup(
      <CardsStrip
        cards={[{ ...DISPATCH, kind: 'sync', proposal: { project: 'WEB' } }]}
        t={en}
        onReview={noop}
        onReject={noop}
      />,
    );
    expect(markup).toContain('>Sync<');
  });
});

describe('a card as the form it opens', () => {
  it('fills the launch card', () => {
    expect(cardChoice(DISPATCH)).toEqual({
      ticket: 'API-1',
      scope: 'review',
      addProjects: ['DOCS'],
    });
  });

  it('starts the child of the master that proposed it, under that master', () => {
    expect(cardChoice({ ...DISPATCH, fromKey: 'm1', fromRole: 'master' })).toEqual({
      ticket: 'API-1',
      scope: 'review',
      addProjects: ['DOCS'],
      master: 'm1',
    });
    expect(cardChoice({ ...DISPATCH, fromKey: 'i1' })).not.toHaveProperty('master');
  });

  it('fills the agent form', () => {
    expect(cardDraft(AGENT)).toEqual({
      name: 'api-reviewer',
      project: 'API',
      description: 'Reviews changes to the api.',
      prompt: 'You review.',
      tools: ['Read', 'Grep'],
    });
  });
});

describe('the origin of a card', () => {
  it('names the role of the session that proposed it', () => {
    const withoutFrom: CardView = {
      id: DISPATCH.id,
      kind: DISPATCH.kind,
      createdAt: DISPATCH.createdAt,
      reason: DISPATCH.reason,
      proposal: DISPATCH.proposal,
    };
    const markup = renderToStaticMarkup(
      <CardsStrip
        cards={[{ ...withoutFrom, fromRole: 'orchestrator' }]}
        t={translator('fr')}
        onReview={noop}
        onReject={noop}
      />,
    );
    expect(markup).toContain('orchestrateur');
  });
});

describe('cardService', () => {
  const SERVICE: CardView = {
    id: 'card-7',
    kind: 'service',
    createdAt: '2026-01-01T10:00:00.000Z',
    fromRole: 'orchestrator',
    reason: 'The tests of API-2 need the queue.',
    proposal: {
      name: 'Queue',
      command: 'docker compose up queue',
      project: 'API',
      port: '5672',
      health: 'port',
      wait_port: '5432',
      variables: ['MODE=test', 'not a variable'],
      secret_variables: ['QUEUE_PASSWORD'],
    },
  };

  it("fills the service editor from the proposal, a secret's value left to the user", () => {
    expect(cardService(SERVICE)).toMatchObject({
      name: 'Queue',
      command: 'docker compose up queue',
      projectKey: 'API',
      port: '5672',
      health: 'port',
      wait: 'port',
      waitPort: '5432',
      start: 'manual',
      variables: [
        { name: 'MODE', value: 'test', secret: false, kept: false },
        { name: 'QUEUE_PASSWORD', value: '', secret: true, kept: false },
      ],
    });
  });

  it('is listed as a service, proposed by the orchestrator', () => {
    const markup = renderToStaticMarkup(
      <CardsStrip cards={[SERVICE]} t={en} onReview={noop} onReject={noop} />,
    );
    expect(markup).toContain('Service');
    expect(markup).toContain('orchestrator');
  });
});

describe('a command card', () => {
  const command = (proposal: CardView['proposal']): CardView => ({
    id: 'card-9',
    kind: 'command',
    createdAt: '2026-01-01T10:00:00.000Z',
    from: 'HD-42 · Orders stay pending',
    fromRole: 'support',
    reason: 'Restart the worker: the queue is stuck.',
    proposal,
  });

  it('shows the whole command, where it runs, and marks one that changes something', () => {
    const markup = renderToStaticMarkup(
      <CardsStrip
        cards={[command({ server: 'app-1', command: 'systemctl restart worker', class: 'write' })]}
        t={en}
        onReview={noop}
        onReject={noop}
      />,
    );
    expect(markup).toContain('<pre class="command" data-data="">systemctl restart worker</pre>');
    expect(markup).toContain('Changes something');
    expect(markup).toContain('class="tag writes"');
    expect(markup).toContain('Run in app-1');
    expect(markup).not.toContain('class: write');
  });

  it('says a command only reads, and names the local shell', () => {
    const markup = renderToStaticMarkup(
      <CardsStrip
        cards={[command({ command: 'ipconfig /all', class: 'read' })]}
        t={en}
        onReview={noop}
        onReject={noop}
      />,
    );
    expect(markup).toContain('Reads only');
    expect(markup).toContain('Run in Local shell');
  });
});
