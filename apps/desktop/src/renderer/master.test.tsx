import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { childLine, FeaturePanel, masterChoice } from './master.js';

const en = translator('en');
const fr = translator('fr');
const noop = () => undefined;

const MASTER: InstanceView = {
  key: 'm1',
  instanceId: 'm1',
  sessionId: 's-m1',
  environment: 'host',
  status: 'idle',
  role: 'master',
  feature: {
    name: 'Faster checkout',
    tickets: ['WEB-1', 'WEB-2', 'WEB-3'],
    status: 'needs-you',
    children: [
      { key: 'c1', ticketId: 'WEB-1', standing: 'working' },
      { key: 'c2', ticketId: 'WEB-2', standing: 'needs-you', why: 'gate', step: 'plan' },
    ],
  },
};

describe('FeaturePanel', () => {
  it('names the feature, the child that needs the user and why, and the tickets with no child', () => {
    const markup = renderToStaticMarkup(<FeaturePanel instance={MASTER} t={en} onSelect={noop} />);
    expect(markup).toContain('Faster checkout');
    expect(markup).toContain('Needs you');
    expect(markup).toContain('WEB-2 needs you: step plan waits at its gate');
    expect(markup).toContain('WEB-1 is working');
    expect(markup).toContain('No child yet: WEB-3');
    // The child that needs the user comes first.
    expect(markup.indexOf('WEB-2 needs you')).toBeLessThan(markup.indexOf('WEB-1 is working'));
  });

  it('says what the feature cost, its master and its children together', () => {
    const costed: InstanceView = {
      ...MASTER,
      feature: {
        name: 'Faster checkout',
        tickets: [],
        status: 'working',
        children: [],
        costUsd: 2.75,
      },
    };
    const markup = renderToStaticMarkup(<FeaturePanel instance={costed} t={en} onSelect={noop} />);
    expect(markup).toContain('Cost so far: $2.75');
    expect(
      renderToStaticMarkup(<FeaturePanel instance={costed} t={fr} onSelect={noop} />),
    ).toContain('Coût jusqu’ici : 2.75 $');
  });

  it('speaks French', () => {
    const markup = renderToStaticMarkup(<FeaturePanel instance={MASTER} t={fr} onSelect={noop} />);
    expect(markup).toContain('WEB-2 vous attend : l’étape plan attend à sa porte');
    expect(markup).toContain('Pas encore d’enfant : WEB-3');
  });
});

describe('childLine', () => {
  it('says that a child waits for its next step to be run', () => {
    const paused = {
      key: 'c1',
      ticketId: 'WEB-1',
      standing: 'needs-you',
      why: 'paused',
      step: 'review',
    };
    expect(childLine(paused, en)).toBe('WEB-1 needs you: step review waits to be run');
    expect(childLine(paused, fr)).toBe('WEB-1 vous attend : l’étape review attend d’être lancée');
  });
});

describe('masterChoice', () => {
  it('starts a master over the tickets chosen, in their order, once a name is given', () => {
    expect(masterChoice(' Faster checkout ', ['WEB-2', 'WEB-1'])).toEqual({
      role: 'master',
      feature: 'Faster checkout',
      tickets: ['WEB-2', 'WEB-1'],
    });
    expect(masterChoice('  ', ['WEB-1'])).toBeUndefined();
    expect(masterChoice('Faster checkout', [])).toBeUndefined();
  });
});
