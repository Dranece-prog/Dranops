import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView, ProjectView, RunView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import {
  emptySupportForm,
  MaskedList,
  SupportDialog,
  supportChoice,
  SupportPanel,
  SupportRuns,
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
        onSaveTemplate={() => Promise.resolve({ ok: true })}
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

describe('SupportRuns', () => {
  const runs: RunView[] = [
    { card: 'card-1', server: 'app-1', command: 'tail -n 50 worker.log', writes: false },
    {
      card: 'card-2',
      server: 'app-1',
      command: 'grep -i error app.log',
      writes: false,
      sent: {
        exitCode: 1,
        masked: [
          { kind: 'password', line: 2 },
          { kind: 'token', line: 7 },
        ],
        filtered: true,
      },
    },
    {
      card: 'card-3',
      server: 'db-1',
      command: 'systemctl restart worker',
      writes: true,
      sent: { exitCode: 0, masked: [], filtered: true },
    },
  ];

  it('shows each command run in full, the ones that change something marked, and what was masked', () => {
    const markup = renderToStaticMarkup(
      <SupportRuns runs={runs} filtered t={en} onFilter={noop} onSend={noop} />,
    );
    expect(markup).toContain('tail -n 50 worker.log');
    expect(markup).toContain('class="run writes"');
    expect(markup.match(/Send the result/g)).toHaveLength(3);
    expect(markup).toContain('Sent, exit code 1.');
    expect(markup).toContain('password, line 2');
    expect(markup).toContain('token, line 7');
    // Copied or read aloud, the tags stay apart.
    expect(markup.replace(/<[^>]+>/g, '')).toContain('password, line 2 token, line 7');
    expect(markup).toContain('Nothing was masked.');
    expect(markup).toContain('Mask secrets before sending');
    expect(markup).not.toContain('The filter is off');
  });

  it('warns while the filter is off', () => {
    const markup = renderToStaticMarkup(
      <SupportRuns runs={[]} filtered={false} t={en} onFilter={noop} onSend={noop} />,
    );
    expect(markup).toContain('class="warning"');
    expect(markup).toContain('The filter is off: what you send goes to the agent as it is');
  });

  it('says a result went without the filter', () => {
    const unfiltered: RunView = {
      card: 'card-4',
      server: 'app-1',
      command: 'env',
      writes: false,
      sent: { exitCode: 0, masked: [], filtered: false },
    };
    const markup = renderToStaticMarkup(
      <SupportRuns runs={[unfiltered]} filtered t={en} onFilter={noop} onSend={noop} />,
    );
    expect(markup).toContain('Sent without the filter.');
  });
});

describe('the support template in the form', () => {
  it('says what each session works in: a clone of the template, prepared, or an empty folder', () => {
    const cloned = renderToStaticMarkup(
      <SupportDialog
        sides={['host', 'wsl:Ubuntu']}
        template={{ path: '/home/user/support-kb', side: 'wsl:Ubuntu', prepare: './prepare.sh' }}
        t={en}
        onStart={noop}
        onCancel={noop}
        onSaveTemplate={() => Promise.resolve({ ok: true })}
      />,
    );
    expect(cloned).toContain('Each session works in its own clone of');
    expect(cloned).toContain('/home/user/support-kb');
    expect(cloned).toContain('Ubuntu (WSL)');
    expect(cloned).toContain('./prepare.sh');
    expect(cloned).toContain('Change');
    const none = renderToStaticMarkup(
      <SupportDialog
        sides={['host']}
        t={en}
        onStart={noop}
        onCancel={noop}
        onSaveTemplate={() => Promise.resolve({ ok: true })}
      />,
    );
    expect(none).toContain('No support template: each session starts in an empty folder.');
  });
});

describe('what was masked in what was sent', () => {
  it('names each masked value with its line, apart, or says nothing was', () => {
    const some = renderToStaticMarkup(
      <MaskedList
        masked={[
          { kind: 'password', line: 2 },
          { kind: 'token', line: 7 },
        ]}
        t={en}
      />,
    );
    expect(some.replace(/<[^>]+>/g, '')).toBe('Masked: password, line 2 token, line 7');
    expect(renderToStaticMarkup(<MaskedList masked={[]} t={en} />)).toContain(
      'Nothing was masked.',
    );
  });
});
