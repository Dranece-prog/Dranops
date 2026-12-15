// Display rules shared by the window and the notifications: pure, translated.

import type { SessionStatus } from '@dranops/core';

import type { InstanceView } from './contract.js';
import type { MessageKey, Translate } from './i18n.js';

/** Glyphs are shown with the words, so states never rely on colour alone. */
export { STATUS_GLYPH } from '@dranops/core';

export const STATUS_KEY: Readonly<Record<SessionStatus, MessageKey>> = {
  'needs-you:permission': 'status.needs-you:permission',
  'needs-you:question': 'status.needs-you:question',
  'needs-you:interrupted': 'status.needs-you:interrupted',
  blocked: 'status.blocked',
  unread: 'status.unread',
  working: 'status.working',
  idle: 'status.idle',
  ended: 'status.ended',
  sleeping: 'status.sleeping',
  archived: 'status.archived',
};

export type Group = 'needs-you' | 'working' | 'quiet' | 'aside';

export const GROUPS: readonly Group[] = ['needs-you', 'working', 'quiet', 'aside'];

export const GROUP_KEY: Readonly<Record<Group, MessageKey>> = {
  'needs-you': 'group.needs-you',
  working: 'group.working',
  quiet: 'group.quiet',
  aside: 'group.aside',
};

export function groupOf(status: SessionStatus): Group {
  if (status.startsWith('needs-you:') || status === 'unread' || status === 'blocked') {
    return 'needs-you';
  }
  if (status === 'working') return 'working';
  if (status === 'idle') return 'quiet';
  return 'aside';
}

/**
 * The instances of each group, in the order they came (the main process sorts
 * them: needs you first, oldest wait first). Empty groups are left out.
 */
export function grouped(
  instances: readonly InstanceView[],
): { group: Group; instances: InstanceView[] }[] {
  return GROUPS.map((group) => {
    const members = instances.filter((i) => groupOf(i.status) === group);
    // What needs the user comes oldest wait first, whatever the reason; an
    // unknown start goes last. Sort is stable: other groups keep their order.
    if (group === 'needs-you') {
      members.sort((a, b) => (a.since ?? '\uffff').localeCompare(b.since ?? '\uffff'));
    }
    return { group, instances: members };
  }).filter((g) => g.instances.length > 0);
}

/** Why an instance has its status, in words; undefined when the status says it all. */
export function reasonText(instance: InstanceView, t: Translate): string | undefined {
  switch (instance.status) {
    case 'needs-you:permission':
      return instance.detail !== undefined
        ? t('reason.permission', { tool: instance.detail })
        : t('reason.permission-any');
    case 'needs-you:question': {
      const gate = instance.workflow?.steps.find((s) => s.state === 'waiting');
      return gate !== undefined ? t('reason.gate', { step: gate.id }) : t('reason.question');
    }
    case 'needs-you:interrupted':
      return t('reason.interrupted');
    case 'unread':
      return t('reason.unread');
    case 'blocked':
      return t('reason.blocked', { detail: instance.detail ?? '' });
    default:
      return instance.detail !== undefined
        ? t('reason.background', { detail: instance.detail })
        : undefined;
  }
}

/** Short age: 45s, 12m, 3h, 2d. */
export function formatAge(since: string, now: string, t: Translate): string {
  const seconds = Math.max(0, Math.round((Date.parse(now) - Date.parse(since)) / 1000));
  if (seconds < 60) return t('time.seconds', { n: seconds });
  if (seconds < 3600) return t('time.minutes', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('time.hours', { n: Math.floor(seconds / 3600) });
  return t('time.days', { n: Math.floor(seconds / 86400) });
}

/** 45m, 3h, 3h 20m, 2d, 2d 3h: the two largest units. */
export function formatDuration(ms: number, t: Translate): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return t('time.under-minute');
  if (minutes < 60) return t('time.minutes', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const m = minutes % 60;
    return m === 0 ? t('time.hours', { n: hours }) : t('time.hours-minutes', { h: hours, m });
  }
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h === 0 ? t('time.days', { n: days }) : t('time.days-hours', { d: days, h });
}

export function formatCost(usd: number, t: Translate): string {
  return usd > 0 && usd < 0.01
    ? t('figure.usd-small')
    : t('figure.usd', { amount: usd.toFixed(2) });
}

/** How an instance is named in a list or a notification. */
export function instanceLabel(instance: InstanceView, t: Translate): string {
  // A support session is named by its request.
  const support = instance.support;
  if (support !== undefined) {
    return support.ticket !== undefined
      ? `${support.ticket} · ${support.summary}`
      : support.summary;
  }
  const name = instance.ticketId ?? instance.title ?? t('status.untitled');
  return instance.projectKey !== undefined && instance.ticketId === undefined
    ? `${instance.projectKey} · ${name}`
    : name;
}
