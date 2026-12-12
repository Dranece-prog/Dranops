import type { HookEvent } from '../agent/events.js';

/** The agent CLI version the hooks were last verified with on one side. */
export interface VerifiedVersion {
  /** `host`, or `wsl:<distribution>`. */
  readonly side: string;
  readonly version: string;
  readonly at: string;
}

/** The first version number in a tool's `--version` output, with any suffix it carries. */
export function parseVersion(text: string): string | undefined {
  return /(?<![0-9.])(\d+\.\d+\.\d+(?:[-.][0-9A-Za-z]+)*)/.exec(text)?.[1];
}

const sameSide = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export type HookVerification =
  | { readonly state: 'verified' | 'changed'; readonly version: string; readonly at: string }
  | { readonly state: 'never' | 'unknown' };

/**
 * Whether the hooks were checked with the agent CLI that is installed now: the
 * hooks rely on events and fields that an update could change.
 */
export function hookVerification(
  side: string,
  current: string | undefined,
  records: readonly VerifiedVersion[],
): HookVerification {
  if (current === undefined) return { state: 'unknown' };
  const record = records.find((r) => sameSide(r.side, side));
  if (!record) return { state: 'never' };
  return {
    state: record.version === current ? 'verified' : 'changed',
    version: record.version,
    at: record.at,
  };
}

/** The line `start` prints when the agent CLI is not the verified version. */
export function verificationNote(
  side: string,
  current: string | undefined,
  records: readonly VerifiedVersion[],
): string | undefined {
  const verification = hookVerification(side, current, records);
  if (verification.state !== 'changed') return undefined;
  return `Note: the agent CLI is ${current ?? ''} but Dranops' hooks were verified with ${verification.version}: run \`dranops doctor --verify\`.`;
}

export function recordVerified(
  records: readonly VerifiedVersion[],
  side: string,
  version: string,
  at: string,
): VerifiedVersion[] {
  return [...records.filter((r) => !sameSide(r.side, side)), { side, version, at }];
}

/** What a short non-interactive session must produce for the hooks to be trusted. */
export const VERIFICATION_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'];

/** What the events of a verification session prove, or what is wrong. */
export function checkVerification(
  events: readonly HookEvent[],
  instance: string,
): { ok: boolean; problems: string[] } {
  if (events.length === 0) {
    return {
      ok: false,
      problems: [
        'no hook event arrived: the hooks did not run, or could not write to the data folder',
      ],
    };
  }
  const problems: string[] = [];
  for (const name of VERIFICATION_EVENTS) {
    const seen = events.filter((e) => e.event === name);
    if (seen.length === 0) problems.push(`no ${name} event arrived`);
    else if (!seen.some((e) => e.instance === instance)) {
      problems.push(`${name} carried no instance id: the environment did not reach the hooks`);
    }
  }
  return { ok: problems.length === 0, problems };
}
