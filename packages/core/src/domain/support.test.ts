import { describe, expect, it } from 'vitest';

import { HOST, wsl } from './environment.js';
import {
  checkSupportRequest,
  isSshDestination,
  SUPPORT_TOOLS,
  type SupportDraft,
} from './support.js';

const draft = (extra: Partial<SupportDraft> = {}): SupportDraft => ({
  channel: 'ticket',
  summary: 'Orders stay pending since this morning',
  target: 'production',
  servers: ['app-1', 'deploy@db.example.com'],
  sshSide: 'host',
  ...extra,
});

describe('a support request', () => {
  it('is kept trimmed, with its servers in order', () => {
    expect(
      checkSupportRequest(
        draft({ summary: '  Orders pending ', ticket: ' HD-42 ', target: ' prod ' }),
      ),
    ).toEqual({
      ok: true,
      request: {
        channel: 'ticket',
        summary: 'Orders pending',
        ticket: 'HD-42',
        target: 'prod',
        servers: ['app-1', 'deploy@db.example.com'],
        sshSide: HOST,
      },
    });
  });

  it('leaves out an empty ticket and empty server lines', () => {
    const checked = checkSupportRequest(draft({ ticket: '  ', servers: ['', 'app-1', '  '] }));
    expect(checked.ok && 'ticket' in checked.request).toBe(false);
    expect(checked.ok && checked.request.servers).toEqual(['app-1']);
  });

  it('runs its SSH terminals in a distribution when asked', () => {
    const checked = checkSupportRequest(draft({ sshSide: 'wsl:Ubuntu-22.04' }));
    expect(checked.ok && checked.request.sshSide).toEqual(wsl('Ubuntu-22.04'));
  });

  it('may have no server: the support works with local commands only', () => {
    const checked = checkSupportRequest(draft({ servers: [] }));
    expect(checked.ok && checked.request.servers).toEqual([]);
  });

  it('names every field that is wrong', () => {
    expect(
      checkSupportRequest(
        draft({
          channel: 'fax',
          summary: ' ',
          target: '',
          sshSide: 'elsewhere',
          servers: ['-oProxyCommand=x'],
        }),
      ),
    ).toEqual({
      ok: false,
      problems: [
        { field: 'channel' },
        { field: 'summary' },
        { field: 'target' },
        { field: 'sshSide' },
        { field: 'servers', server: '-oProxyCommand=x' },
      ],
    });
  });

  it('refuses the same server twice', () => {
    expect(checkSupportRequest(draft({ servers: ['app-1', 'app-1'] }))).toEqual({
      ok: false,
      problems: [{ field: 'servers', server: 'app-1' }],
    });
  });
});

describe('an SSH destination', () => {
  it.each(['app-1', 'db.example.com', 'deploy@db.example.com', 'user@10.0.0.4', 'host_2'])(
    'takes %s',
    (destination) => {
      expect(isSshDestination(destination)).toBe(true);
    },
  );

  it.each([
    '',
    '-oProxyCommand=touch x',
    '-p',
    'app 1',
    'app;rm -rf /',
    'app`id`',
    '$(id)',
    'a"b',
    "a'b",
    '@host',
    'user@',
    'a@b@c',
    '-l@host',
  ])('refuses %j', (destination) => {
    expect(isSshDestination(destination)).toBe(false);
  });
});

describe('the support tools', () => {
  it('are the proposals of commands, their status and the notes, nothing of development', () => {
    expect(SUPPORT_TOOLS).toEqual([
      'propose_remote_command',
      'propose_local_command',
      'card_status',
      'read_result',
      'add_note',
      'list_notes',
    ]);
  });
});
