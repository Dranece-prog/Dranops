// Which instances to notify about, and when one counts as seen. Pure: the timing
// rule is the core's (an alert once per entry into a state that held 5 s, none
// for what is already there at startup), shared with `dranops watch`.

import { nextAlerts, type AlertMemory } from '@dranops/core';

import type { InstanceView } from '../shared/contract.js';
import { instanceLabel, reasonText, STATUS_KEY } from '../shared/format.js';
import type { Translate } from '../shared/i18n.js';

/** What the user is looking at. */
export interface Attention {
  readonly focused: boolean;
  /** The key of the instance the window displays. */
  readonly displayed?: string;
}

export function dueNotifications(
  memory: AlertMemory | undefined,
  instances: readonly InstanceView[],
  now: string,
  attention: Attention,
): { readonly memory: AlertMemory; readonly notify: InstanceView[] } {
  const watched = instances.map((item) => ({
    key: item.key,
    status: { status: item.status, ...(item.since !== undefined ? { since: item.since } : {}) },
    item,
  }));
  const { memory: next, alerts } = nextAlerts(memory, watched, now);
  // Silent for the instance on screen in a focused window: the user sees it already.
  const notify = alerts
    .filter((a) => !(attention.focused && attention.displayed === a.key))
    .map((a) => a.item);
  return { memory: next, notify };
}

/** The notification's words: who, and why it needs the user. */
export function notificationText(
  instance: InstanceView,
  t: Translate,
): { readonly title: string; readonly body: string } {
  const label = instanceLabel(instance, t);
  return {
    title:
      instance.status === 'unread'
        ? t('notify.unread-title', { label })
        : t('notify.title', { label }),
    body: reasonText(instance, t) ?? t(STATUS_KEY[instance.status]),
  };
}

/** A notification's options: silent once the user turned the sound off. */
export function notificationOptions(
  text: { readonly title: string; readonly body: string },
  appearance: { readonly sound?: boolean } | undefined,
): { readonly title: string; readonly body: string; readonly silent: boolean } {
  return { ...text, silent: appearance?.sound === false };
}

/** The seen time is written at most this often for one session. */
export const SEEN_WRITE_MS = 5000;

/**
 * The session to mark as seen now: the displayed instance's, when the window is
 * focused, it has an answer not read yet, and it was not written in the last 5 s.
 */
export function seenDue(
  instances: readonly InstanceView[],
  attention: Attention,
  lastWrites: ReadonlyMap<string, number>,
  nowMs: number,
): string | undefined {
  if (!attention.focused || attention.displayed === undefined) return undefined;
  const shown = instances.find((i) => i.key === attention.displayed);
  if (shown?.status !== 'unread') return undefined;
  const last = lastWrites.get(shown.sessionId);
  if (last !== undefined && nowMs - last < SEEN_WRITE_MS) return undefined;
  return shown.sessionId;
}
