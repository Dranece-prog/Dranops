import { describe, expect, it } from 'vitest';

import type { InstanceView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { dueNotifications, notificationOptions, notificationText, seenDue } from './attention.js';

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds)).toISOString();

function view(key: string, status: InstanceView['status'], extra: Partial<InstanceView> = {}) {
  return { key, sessionId: `s-${key}`, environment: 'host', status, ...extra };
}

/** Looks at the same instances at several times, like successive passes. */
function run(
  looks: { seconds: number; instances: InstanceView[] }[],
  attention: { focused: boolean; displayed?: string },
): string[][] {
  let memory;
  const out: string[][] = [];
  for (const look of looks) {
    const due = dueNotifications(memory, look.instances, at(look.seconds), attention);
    memory = due.memory;
    out.push(due.notify.map((i) => i.key));
  }
  return out;
}

describe('dueNotifications', () => {
  const working = [view('a', 'working')];
  const asking = [view('a', 'needs-you:permission', { detail: 'Bash' })];

  it('never notifies at startup, for what is already waiting', () => {
    expect(
      run(
        [
          { seconds: 0, instances: asking },
          { seconds: 10, instances: asking },
        ],
        { focused: false },
      ),
    ).toEqual([[], []]);
  });

  it('notifies once, after the state held 5 s, when the window is not focused', () => {
    const looks = [
      { seconds: 0, instances: working },
      { seconds: 2, instances: asking },
      { seconds: 6, instances: asking },
      { seconds: 8, instances: asking },
      { seconds: 30, instances: asking },
    ];
    expect(run(looks, { focused: false })).toEqual([[], [], [], ['a'], []]);
  });

  it('stays silent for the instance on screen in a focused window, not for another one', () => {
    const looks = [
      { seconds: 0, instances: [...working, view('b', 'working')] },
      { seconds: 1, instances: [...asking, view('b', 'needs-you:question')] },
      { seconds: 7, instances: [...asking, view('b', 'needs-you:question')] },
    ];
    expect(run(looks, { focused: true, displayed: 'a' })).toEqual([[], [], ['b']]);
    expect(run(looks, { focused: false, displayed: 'a' })).toEqual([[], [], ['a', 'b']]);
  });

  it('says the reason in the notification', () => {
    const t = translator('en');
    expect(
      notificationText(view('a', 'needs-you:permission', { ticketId: 'WEB-1', detail: 'Bash' }), t),
    ).toEqual({
      title: 'WEB-1 needs you',
      body: 'asks permission to use Bash',
    });
    expect(
      notificationText(view('a', 'unread', { title: 'Fix it', projectKey: 'API' }), t),
    ).toEqual({
      title: 'API · Fix it answered',
      body: 'answered, not read yet',
    });
    expect(
      notificationText(view('a', 'needs-you:question', { ticketId: 'WEB-1' }), translator('fr'))
        .body,
    ).toBe('pose une question');
  });
});

describe('seenDue', () => {
  const unread = [view('a', 'unread'), view('b', 'unread')];

  it('marks the displayed unread instance in a focused window', () => {
    expect(seenDue(unread, { focused: true, displayed: 'a' }, new Map(), 0)).toBe('s-a');
  });

  it('marks nothing when unfocused, when nothing is displayed, or when it is not unread', () => {
    expect(seenDue(unread, { focused: false, displayed: 'a' }, new Map(), 0)).toBeUndefined();
    expect(seenDue(unread, { focused: true }, new Map(), 0)).toBeUndefined();
    expect(
      seenDue([view('a', 'working')], { focused: true, displayed: 'a' }, new Map(), 0),
    ).toBeUndefined();
  });

  it('writes at most every 5 s for one session', () => {
    const writes = new Map([['s-a', 10_000]]);
    expect(seenDue(unread, { focused: true, displayed: 'a' }, writes, 14_999)).toBeUndefined();
    expect(seenDue(unread, { focused: true, displayed: 'a' }, writes, 15_000)).toBe('s-a');
  });
});

describe('notificationOptions', () => {
  it('is silent once the sound is turned off, whatever raised it', () => {
    const text = { title: 'Dranops', body: 'The api service fails' };
    expect(notificationOptions(text, { sound: false })).toEqual({ ...text, silent: true });
    expect(notificationOptions(text, { sound: true })).toEqual({ ...text, silent: false });
    expect(notificationOptions(text, undefined)).toEqual({ ...text, silent: false });
  });
});
