import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { translator } from '../shared/i18n.js';
import { LaunchSetEditor, launchRows, rowsDraft } from './launch-set.js';

const en = translator('en');
const noop = () => undefined;

const TERMINALS = [
  { name: 'database', command: 'docker compose up db' },
  { name: 'backend', command: 'npm run api', waitFor: { kind: 'port' as const, port: 5432 } },
  {
    name: 'frontend',
    command: 'npm run dev',
    waitFor: { kind: 'output' as const, service: 'backend', pattern: 'listening' },
  },
];

describe('the launch terminals form', () => {
  it('goes from terminals to rows and back', () => {
    const rows = launchRows(TERMINALS);
    expect(rows[1]).toEqual({
      name: 'backend',
      command: 'npm run api',
      wait: 'port',
      port: '5432',
      after: '',
      pattern: '',
    });
    expect(rowsDraft(rows)).toEqual(TERMINALS);
  });

  it('shows each terminal and its problem', () => {
    const markup = renderToStaticMarkup(
      <LaunchSetEditor
        projectKey="WEB"
        terminals={TERMINALS}
        problems={[
          { index: 2, message: { key: 'launch-problem.wait-cycle', params: { name: 'frontend' } } },
        ]}
        t={en}
        onSave={noop}
        onClose={noop}
      />,
    );
    expect(markup).toContain('Launch terminals of WEB');
    expect(markup).toContain('docker compose up db');
    expect(markup).toContain(
      'frontend waits for a terminal that waits for it: it would never start.',
    );
  });
});
