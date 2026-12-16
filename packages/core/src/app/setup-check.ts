// The setup check: what Dranops needs on this machine, found or missing, and
// how to fix it. Pure: the command line finds the facts, this decides what
// they mean; the desktop app shows the same checks in the user's language.

import { ROLE_AGENTS } from '../domain/role.js';
import type { TrackerService } from '../domain/project.js';
import type { HookVerification } from './doctor.js';
import { TRACKER_NAMES, trackerSetupCommand, type TrackerServerState } from './trackers.js';

/** The oldest Node.js major version the hooks run on. */
export const HOOKS_NODE_MAJOR = 18;

export const CHECK_STATES = ['ok', 'warn', 'missing'] as const;
/** `missing` stops something from working; `warn` is worth a look. */
export type CheckState = (typeof CHECK_STATES)[number];

export const CHECK_AREAS = ['tools', 'github', 'projects', 'roles', 'tickets'] as const;
export type CheckArea = (typeof CHECK_AREAS)[number];

/** What a check found: its text in each language is chosen from this. */
export type CheckCode =
  | 'agent.ok'
  | 'agent.missing-host'
  | 'agent.missing-wsl'
  | 'git.ok'
  | 'git.missing'
  | 'node.ok'
  | 'node.old'
  | 'node.missing'
  | 'hooks.verified'
  | 'hooks.changed'
  | 'hooks.never'
  | 'hooks.unknown'
  | 'distro.stopped'
  | 'gh.ok'
  | 'gh.signed-out'
  | 'gh.missing'
  | 'project.ok'
  | 'project.no-folder'
  | 'project.not-git'
  | 'project.unreachable'
  | 'role.default'
  | 'role.own'
  | 'role.narrowed'
  | 'tickets.github'
  | 'tickets.no-gh'
  | 'tickets.tracker'
  | 'tickets.tracker-signed-out'
  | 'tickets.tracker-failed'
  | 'tickets.tracker-no-server'
  | 'tickets.tracker-unknown'
  | 'tickets.local';

export interface SetupCheck {
  readonly area: CheckArea;
  /** `agent`, `git`, `node`, `hooks`, `distro`, `gh`, a project key, a role's agent, `local`. */
  readonly subject: string;
  /** For the tools: `host` or `wsl:<distribution>`. */
  readonly side?: string;
  readonly state: CheckState;
  readonly code: CheckCode;
  readonly params: Readonly<Record<string, string>>;
}

/** What one side (this machine, or a distribution) has to run sessions. */
export interface SideFindings {
  /** `host`, or `wsl:<distribution>`. */
  readonly side: string;
  readonly distro?: string;
  readonly agent?: { readonly path: string; readonly version?: string };
  readonly git?: string;
  /** Text shown for Node.js, and whether it is recent enough for the hooks. */
  readonly node?: { readonly text: string; readonly recent: boolean };
  readonly hooks: HookVerification;
}

export interface ProjectFindings {
  readonly key: string;
  readonly path: string;
  /** `unreachable`: in a distribution that is not running. */
  readonly state: 'ok' | 'no-folder' | 'not-git' | 'unreachable';
  /** `<owner>/<name>` when its tickets also come from GitHub. */
  readonly github?: string;
  /** Its Linear team or Asana project, and the state of the server it is read with. */
  readonly tracker?: {
    readonly service: TrackerService;
    readonly scope: string;
    /** `unknown`: the servers could not be listed. */
    readonly server: TrackerServerState | 'unknown';
    /** The folder where the agent CLI reads it, its servers registered there. */
    readonly folder: string;
  };
}

/** A definition of the user's own with a role's name. */
export interface RoleFindings {
  readonly name: string;
  readonly file: string;
  /** The tools it lists; empty when it lists none. */
  readonly tools: readonly string[];
}

export interface SetupFindings {
  readonly sides: readonly SideFindings[];
  /** Distributions holding a project that are not running: not checked. */
  readonly stopped: readonly string[];
  readonly gh: {
    readonly found: boolean;
    readonly version?: string;
    /** Undefined when it was not asked. */
    readonly signedIn?: boolean;
  };
  readonly projects: readonly ProjectFindings[];
  readonly roles: readonly RoleFindings[];
}

function sideChecks(found: SideFindings): SetupCheck[] {
  const { side } = found;
  const where = found.distro !== undefined ? `in ${found.distro}` : 'on the PATH';
  const check = (
    subject: string,
    state: CheckState,
    code: CheckCode,
    params: Record<string, string> = {},
  ): SetupCheck => ({ area: 'tools', subject, side, state, code, params });
  const checks: SetupCheck[] = [];
  if (found.agent) {
    checks.push(
      check('agent', 'ok', 'agent.ok', {
        path: found.agent.path,
        ...(found.agent.version !== undefined ? { version: found.agent.version } : {}),
      }),
    );
  } else if (found.distro === undefined) {
    checks.push(check('agent', 'missing', 'agent.missing-host'));
  } else {
    checks.push(check('agent', 'missing', 'agent.missing-wsl', { distro: found.distro }));
  }
  checks.push(
    found.git !== undefined
      ? check('git', 'ok', 'git.ok', { version: found.git })
      : check('git', 'missing', 'git.missing', { where }),
  );
  if (found.node === undefined) checks.push(check('node', 'missing', 'node.missing', { where }));
  else if (found.node.recent)
    checks.push(check('node', 'ok', 'node.ok', { version: found.node.text }));
  else {
    checks.push(
      check('node', 'missing', 'node.old', {
        version: found.node.text,
        min: String(HOOKS_NODE_MAJOR),
      }),
    );
  }
  const hooks = found.hooks;
  switch (hooks.state) {
    case 'verified':
      checks.push(
        check('hooks', 'ok', 'hooks.verified', {
          version: hooks.version,
          day: hooks.at.slice(0, 10),
        }),
      );
      break;
    case 'changed':
      checks.push(
        check('hooks', 'warn', 'hooks.changed', {
          current: found.agent?.version ?? '?',
          version: hooks.version,
        }),
      );
      break;
    case 'never':
      checks.push(check('hooks', 'warn', 'hooks.never'));
      break;
    case 'unknown':
      checks.push(check('hooks', 'warn', 'hooks.unknown'));
      break;
  }
  return checks;
}

/** Every check, in the order they are shown: tools, gh, projects, roles, tickets. */
export function setupChecks(found: SetupFindings): SetupCheck[] {
  const checks = found.sides.flatMap(sideChecks);
  for (const distro of found.stopped) {
    checks.push({
      area: 'tools',
      subject: 'distro',
      side: `wsl:${distro}`,
      state: 'warn',
      code: 'distro.stopped',
      params: { distro },
    });
  }
  const linked = found.projects.filter((p) => p.github !== undefined);
  const needed = linked.length > 0;
  const ghReady = found.gh.found && found.gh.signedIn !== false;
  checks.push(
    !found.gh.found
      ? {
          area: 'github',
          subject: 'gh',
          state: needed ? 'missing' : 'warn',
          code: 'gh.missing',
          params: {},
        }
      : found.gh.signedIn === false
        ? {
            area: 'github',
            subject: 'gh',
            state: needed ? 'missing' : 'warn',
            code: 'gh.signed-out',
            params: {},
          }
        : {
            area: 'github',
            subject: 'gh',
            state: 'ok',
            code: 'gh.ok',
            params: found.gh.version !== undefined ? { version: found.gh.version } : {},
          },
  );
  for (const p of found.projects) {
    const params = { key: p.key, path: p.path };
    checks.push(
      p.state === 'ok'
        ? { area: 'projects', subject: p.key, state: 'ok', code: 'project.ok', params }
        : p.state === 'unreachable'
          ? { area: 'projects', subject: p.key, state: 'warn', code: 'project.unreachable', params }
          : {
              area: 'projects',
              subject: p.key,
              state: 'missing',
              code: p.state === 'no-folder' ? 'project.no-folder' : 'project.not-git',
              params,
            },
    );
  }
  for (const name of Object.values(ROLE_AGENTS)) {
    const own = found.roles.find((r) => r.name === name);
    checks.push(
      own === undefined
        ? { area: 'roles', subject: name, state: 'ok', code: 'role.default', params: { name } }
        : own.tools.length > 0
          ? {
              area: 'roles',
              subject: name,
              state: 'warn',
              code: 'role.narrowed',
              params: { name, file: own.file, tools: own.tools.join(', ') },
            }
          : {
              area: 'roles',
              subject: name,
              state: 'ok',
              code: 'role.own',
              params: { name, file: own.file },
            },
    );
  }
  for (const p of linked) {
    const params = { key: p.key, repo: p.github ?? '' };
    checks.push(
      ghReady
        ? { area: 'tickets', subject: p.key, state: 'ok', code: 'tickets.github', params }
        : { area: 'tickets', subject: p.key, state: 'missing', code: 'tickets.no-gh', params },
    );
  }
  for (const p of found.projects) {
    if (p.tracker === undefined) continue;
    const { service, scope, server, folder } = p.tracker;
    const params = { key: p.key, service, scope, folder };
    const [state, code]: [CheckState, CheckCode] =
      server === 'connected'
        ? ['ok', 'tickets.tracker']
        : server === 'signed-out'
          ? ['missing', 'tickets.tracker-signed-out']
          : server === 'failed'
            ? ['missing', 'tickets.tracker-failed']
            : server === 'missing'
              ? ['missing', 'tickets.tracker-no-server']
              : ['warn', 'tickets.tracker-unknown'];
    checks.push({ area: 'tickets', subject: p.key, state, code, params });
  }
  if (!needed && !found.projects.some((p) => p.tracker !== undefined)) {
    checks.push({
      area: 'tickets',
      subject: 'local',
      state: 'ok',
      code: 'tickets.local',
      params: {},
    });
  }
  return checks;
}

/** The checks that stop something from working. */
export function setupProblems(checks: readonly SetupCheck[]): SetupCheck[] {
  return checks.filter((c) => c.state === 'missing');
}

/** A check in English, for the command line; the desktop app has its own texts. */
export function checkText(check: SetupCheck): string {
  const p = (name: string): string => check.params[name] ?? '';
  switch (check.code) {
    case 'agent.ok':
      return `${check.params.version ?? 'version unknown'} (${p('path')})`;
    case 'agent.missing-host':
      return 'not found on the PATH (install it, or set DRANOPS_AGENT_PATH)';
    case 'agent.missing-wsl':
      return `not found in ${p('distro')} (looked on the PATH of an interactive bash and where its installers put it)`;
    case 'git.ok':
      return p('version');
    case 'git.missing':
    case 'node.missing':
      return `not found ${p('where')}`;
    case 'node.ok':
      return p('version');
    case 'node.old':
      return `${p('version')}: the hooks need ${p('min')} or later`;
    case 'hooks.verified':
      return `verified with ${p('version')} on ${p('day')}`;
    case 'hooks.changed':
      return `the agent CLI is ${p('current')}, hooks were verified with ${p('version')}: run \`dranops doctor --verify\``;
    case 'hooks.never':
      return 'never verified with this agent CLI: run `dranops doctor --verify`';
    case 'hooks.unknown':
      return 'needs the agent CLI';
    case 'distro.stopped':
      return 'not running: not checked (start it, then run doctor again)';
    case 'gh.ok':
      return `GitHub CLI ${check.params.version ?? ''}`.trimEnd() + ', signed in';
    case 'gh.signed-out':
      return 'GitHub CLI found but not signed in: run `gh auth login`';
    case 'gh.missing':
      return check.state === 'missing'
        ? 'GitHub CLI not found: a project reads its tickets from GitHub. Install it from https://cli.github.com, then run `gh auth login`'
        : 'GitHub CLI not found: only needed for tickets from GitHub (https://cli.github.com)';
    case 'project.ok':
      return p('path');
    case 'project.no-folder':
      return `${p('path')} does not exist any more`;
    case 'project.not-git':
      return `${p('path')} is not a git repository`;
    case 'project.unreachable':
      return `${p('path')}: its distribution is not running, not checked`;
    case 'role.default':
      return "Dranops' own definition";
    case 'role.own':
      return `your own definition, ${p('file')}`;
    case 'role.narrowed':
      return `your own definition lists its tools (${p('tools')}): the session gets only those, and loses Dranops' tools. Remove the tools line from ${p('file')}`;
    case 'tickets.github':
      return `GitHub issues of ${p('repo')}`;
    case 'tickets.no-gh':
      return `GitHub issues of ${p('repo')}: needs the GitHub CLI, signed in`;
    case 'tickets.tracker':
      return `${trackerWhat(check)}, read by the agent CLI`;
    case 'tickets.tracker-signed-out':
      return `${trackerWhat(check)}: its server is not signed in. Run claude in ${p('folder')}, then /mcp`;
    case 'tickets.tracker-failed':
      return `${trackerWhat(check)}: its server does not connect. Run claude in ${p('folder')}, then /mcp`;
    case 'tickets.tracker-no-server':
      return `${trackerWhat(check)}: no server to read it with. In ${p('folder')}, run ${trackerSetupCommand(trackerService(check))}, then sign in with /mcp`;
    case 'tickets.tracker-unknown':
      return `${trackerWhat(check)}: its server could not be checked`;
    case 'tickets.local':
      return 'local tickets only';
  }
}

const trackerService = (check: SetupCheck): TrackerService =>
  check.params.service === 'asana' ? 'asana' : 'linear';

/** "Linear team SHOP", "Asana project "Web shop"". */
function trackerWhat(check: SetupCheck): string {
  const service = trackerService(check);
  const scope = check.params.scope ?? '';
  return service === 'linear'
    ? `${TRACKER_NAMES.linear} team ${scope}`
    : `${TRACKER_NAMES.asana} project "${scope}"`;
}
