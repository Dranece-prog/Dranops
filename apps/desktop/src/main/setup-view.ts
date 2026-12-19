// The setup check as the window gets it: the command line's `doctor --json`,
// or the demo's fabricated checks.

import { CHECK_AREAS, CHECK_STATES, type SetupCheck } from '@dranops/core';

import type { Message } from '../shared/contract.js';

function isCheck(value: unknown): value is SetupCheck {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    CHECK_AREAS.some((a) => a === v.area) &&
    CHECK_STATES.some((s) => s === v.state) &&
    typeof v.subject === 'string' &&
    typeof v.code === 'string' &&
    typeof v.params === 'object' &&
    v.params !== null &&
    Object.values(v.params).every((p) => typeof p === 'string')
  );
}

/** The checks `doctor --json` printed. */
export function parseSetupOutput(
  out: string,
): { ok: true; checks: SetupCheck[] } | { ok: false; error: Message } {
  const wrong = { ok: false, error: { key: 'error.setup-output' } } as const;
  let data: unknown;
  try {
    data = JSON.parse(out);
  } catch {
    return wrong;
  }
  const checks = (data as { checks?: unknown } | null)?.checks;
  if (!Array.isArray(checks) || !checks.every(isCheck)) return wrong;
  return { ok: true, checks };
}

/** `dranops config quota-probe`'s arguments; undefined for a value it would refuse. */
export function quotaProbeArgs(minutes: number | undefined): string[] | undefined {
  if (minutes === undefined) return ['config', 'quota-probe', 'off'];
  return Number.isInteger(minutes) && minutes > 0
    ? ['config', 'quota-probe', String(minutes)]
    : undefined;
}

/** Fabricated: a demo machine without the GitHub CLI. */
export const DEMO_CHECKS: readonly SetupCheck[] = [
  {
    area: 'tools',
    subject: 'agent',
    side: 'host',
    state: 'ok',
    code: 'agent.ok',
    params: { version: '2.1.0', path: 'C:\\Users\\user\\.local\\bin\\agent.exe' },
  },
  {
    area: 'tools',
    subject: 'git',
    side: 'host',
    state: 'ok',
    code: 'git.ok',
    params: { version: 'git version 2.49.0' },
  },
  {
    area: 'tools',
    subject: 'node',
    side: 'host',
    state: 'ok',
    code: 'node.ok',
    params: { version: '22.4.0' },
  },
  {
    area: 'tools',
    subject: 'hooks',
    side: 'host',
    state: 'ok',
    code: 'hooks.verified',
    params: { version: '2.1.0', day: '2026-12-01' },
  },
  { area: 'github', subject: 'gh', state: 'missing', code: 'gh.missing', params: {} },
  {
    area: 'projects',
    subject: 'WEB',
    state: 'ok',
    code: 'project.ok',
    params: { key: 'WEB', path: 'C:\\work\\web-shop' },
  },
  {
    area: 'projects',
    subject: 'API',
    state: 'ok',
    code: 'project.ok',
    params: { key: 'API', path: 'C:\\work\\api' },
  },
  {
    area: 'projects',
    subject: 'DOCS',
    state: 'ok',
    code: 'project.ok',
    params: { key: 'DOCS', path: '/home/user/docs' },
  },
  {
    area: 'roles',
    subject: 'orchestrator',
    state: 'ok',
    code: 'role.default',
    params: { name: 'orchestrator' },
  },
  {
    area: 'roles',
    subject: 'master',
    state: 'ok',
    code: 'role.default',
    params: { name: 'master' },
  },
  {
    area: 'roles',
    subject: 'project-manager',
    state: 'ok',
    code: 'role.default',
    params: { name: 'project-manager' },
  },
  {
    area: 'roles',
    subject: 'support',
    state: 'ok',
    code: 'role.default',
    params: { name: 'support' },
  },
  {
    area: 'tickets',
    subject: 'WEB',
    state: 'missing',
    code: 'tickets.no-gh',
    params: { key: 'WEB', repo: 'example-owner/web-shop' },
  },
];
