import { describe, expect, it } from 'vitest';

import { decodeCollection, encodeCollection } from '../store/collection.js';
import { verifiedSpec } from '../store/collections.js';
import {
  checkVerification,
  hookVerification,
  parseVersion,
  recordVerified,
  VERIFICATION_EVENTS,
  verificationNote,
  type VerifiedVersion,
} from './doctor.js';

const NOW = '2026-01-10T12:00:00.000Z';
const records: VerifiedVersion[] = [
  { side: 'host', version: '2.1.345', at: '2026-01-01T00:00:00.000Z' },
  { side: 'wsl:Ubuntu', version: '2.1.337', at: '2026-01-02T00:00:00.000Z' },
];

describe('parseVersion', () => {
  it.each([
    ['2.1.345 (Claude Code)\n', '2.1.345'],
    ['git version 2.49.0.windows.1\n', '2.49.0.windows.1'],
    ['claude 2.1.337', '2.1.337'],
    ['v22.18.0', '22.18.0'],
    ['2.1.345-beta.2 (Claude Code)', '2.1.345-beta.2'],
  ])('%j → %s', (text, version) => {
    expect(parseVersion(text)).toBe(version);
  });

  it.each(['', 'command not found', 'Usage: claude [options]'])('finds none in %j', (text) => {
    expect(parseVersion(text)).toBeUndefined();
  });
});

describe('hookVerification', () => {
  it('is verified when the recorded version is the current one', () => {
    expect(hookVerification('host', '2.1.345', records)).toEqual({
      state: 'verified',
      version: '2.1.345',
      at: '2026-01-01T00:00:00.000Z',
    });
  });

  it('has changed when the agent CLI was updated since', () => {
    expect(hookVerification('host', '2.1.346', records)).toEqual({
      state: 'changed',
      version: '2.1.345',
      at: '2026-01-01T00:00:00.000Z',
    });
  });

  it('is never when this side has no record, whatever the other sides say', () => {
    expect(hookVerification('wsl:Debian', '2.1.337', records)).toEqual({ state: 'never' });
  });

  it('is unknown when the version of the agent CLI could not be read', () => {
    expect(hookVerification('host', undefined, records)).toEqual({ state: 'unknown' });
  });

  it('compares sides without regard to letter case', () => {
    expect(hookVerification('wsl:ubuntu', '2.1.337', records).state).toBe('verified');
  });
});

describe('verificationNote', () => {
  it('says the hooks should be verified again when the version changed', () => {
    expect(verificationNote('host', '2.1.346', records)).toBe(
      "Note: the agent CLI is 2.1.346 but Dranops' hooks were verified with 2.1.345: run `dranops doctor --verify`.",
    );
  });

  it('says nothing when verified, never verified or unreadable', () => {
    expect(verificationNote('host', '2.1.345', records)).toBeUndefined();
    expect(verificationNote('wsl:Debian', '1.0.0', records)).toBeUndefined();
    expect(verificationNote('host', undefined, records)).toBeUndefined();
  });
});

describe('recordVerified', () => {
  it('replaces the record of a side and keeps the others', () => {
    expect(recordVerified(records, 'host', '2.1.346', NOW)).toEqual([
      records[1],
      { side: 'host', version: '2.1.346', at: NOW },
    ]);
  });

  it('adds a side seen for the first time', () => {
    expect(recordVerified([], 'host', '2.1.346', NOW)).toEqual([
      { side: 'host', version: '2.1.346', at: NOW },
    ]);
  });
});

describe('checkVerification', () => {
  const at = '2026-01-10T12:00:00.000Z';
  const event = (name: string, instance?: string) => ({
    event: name,
    ts: at,
    ...(instance !== undefined ? { instance } : {}),
  });
  const all = (instance: string) => VERIFICATION_EVENTS.map((e) => event(e, instance));

  it('expects the start, the prompt, the end of turn and the end of the session', () => {
    expect(VERIFICATION_EVENTS).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd']);
  });

  it('passes when every expected event arrived with the instance id', () => {
    expect(checkVerification(all('v-1'), 'v-1')).toEqual({ ok: true, problems: [] });
  });

  it('names each expected event that never came', () => {
    const events = all('v-1').filter((e) => e.event !== 'Stop' && e.event !== 'SessionEnd');
    expect(checkVerification(events, 'v-1')).toEqual({
      ok: false,
      problems: ['no Stop event arrived', 'no SessionEnd event arrived'],
    });
  });

  it('says so when nothing arrived at all', () => {
    expect(checkVerification([], 'v-1')).toEqual({
      ok: false,
      problems: [
        'no hook event arrived: the hooks did not run, or could not write to the data folder',
      ],
    });
  });

  it('fails when the instance id did not reach the hooks', () => {
    const events = [event('SessionStart'), ...all('v-1').slice(1)];
    expect(checkVerification(events, 'v-1')).toEqual({
      ok: false,
      problems: ['SessionStart carried no instance id: the environment did not reach the hooks'],
    });
  });

  it('ignores events of another instance', () => {
    expect(checkVerification(all('other'), 'v-1').ok).toBe(false);
  });
});

describe('verified versions are stored', () => {
  it('round-trips', () => {
    expect(decodeCollection(verifiedSpec, encodeCollection(verifiedSpec, records))).toEqual({
      ok: true,
      value: records,
    });
  });
});
