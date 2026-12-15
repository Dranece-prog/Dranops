import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView, ProjectView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import {
  emptySupportForm,
  SupportDialog,
  supportChoice,
  SupportPanel,
  supportSides,
} from './support.js';

const en = translator('en');
const noop = () => undefined;

const project = (environment: string): ProjectView => ({
  id: environment,
  key: environment.toUpperCase(),
  name: environment,
  environment,
  path: '/work',
});

describe('the support request form', () => {
  it('offers this computer and each distribution a project lives in', () => {
    expect(
      supportSides([
        project('host'),
        project('wsl:Ubuntu'),
        project('wsl:Ubuntu'),
        project('wsl:Debian'),
      ]),
    ).toEqual(['host', 'wsl:Ubuntu', 'wsl:Debian']);
  });

  it('gives a start choice once the request is complete, a server per line', () => {
    const form = {
      ...emptySupportForm(),
      channel: 'email',
      summary: ' Orders stay pending ',
      ticket: 'HD-42',
      target: 'production',
      servers: 'app-1\n\n deploy@db-1 \n',
      sshSide: 'wsl:Ubuntu',
    };
    expect(supportChoice(form)).toEqual({
      choice: {
        role: 'support',
        support: {
          channel: 'email',
          summary: 'Orders stay pending',
          ticket: 'HD-42',
          target: 'production',
          servers: ['app-1', 'deploy@db-1'],
          sshSide: 'wsl:Ubuntu',
        },
      },
      problems: [],
    });
  });

  it('gives no choice while the request is incomplete, and names a server ssh would not take', () => {
    const checked = supportChoice({ ...emptySupportForm(), servers: 'app 1' });
    expect(checked.choice).toBeUndefined();
    const markup = renderToStaticMarkup(
      <SupportDialog
        sides={['host', 'wsl:Ubuntu']}
        initial={{ ...emptySupportForm(), servers: 'app 1' }}
        t={en}
        onStart={noop}
        onCancel={noop}
      />,
    );
    expect(markup).toContain('New support request');
    expect(markup).toContain('Ubuntu (WSL)');
    expect(markup).toContain('“app 1” is not a server ssh takes');
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Start<\/button>/);
  });
});

describe('a support session’s request', () => {
  const instance: InstanceView = {
    key: 's1',
    instanceId: 's1',
    sessionId: 's',
    environment: 'host',
    status: 'idle',
    role: 'support',
    support: {
      channel: 'phone',
      summary: 'Slow pages',
      target: 'production',
      servers: ['app-1', 'db-1'],
      sshSide: 'wsl:Ubuntu',
    },
  };

  it('shows the request and a button to open each server’s terminal', () => {
    const markup = renderToStaticMarkup(
      <SupportPanel instance={instance} t={en} onOpenSsh={noop} />,
    );
    expect(markup).toContain('Slow pages');
    expect(markup).toContain('Phone');
    expect(markup).toContain('production');
    expect(markup).toContain('Ubuntu (WSL)');
    expect(markup.match(/Open a terminal/g)).toHaveLength(2);
  });

  it('says when there is no server', () => {
    const local: InstanceView = {
      ...instance,
      support: {
        channel: 'phone',
        summary: 'Slow pages',
        target: 'production',
        servers: [],
        sshSide: 'host',
      },
    };
    const markup = renderToStaticMarkup(<SupportPanel instance={local} t={en} onOpenSsh={noop} />);
    expect(markup).toContain('No server: local commands only.');
  });
});
