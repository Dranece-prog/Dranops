import { parseEnvironment } from '../domain/environment.js';
import type { VerifiedVersion } from '../app/doctor.js';
import type { Instance } from '../domain/instance.js';
import { AGENT_SIDES, PROJECT_KEY_PATTERN, type Project } from '../domain/project.js';
import { TICKET_CODE_PATTERN, type Ticket } from '../domain/ticket.js';
import {
  arrayOf,
  isNonEmptyString,
  isOneOf,
  isString,
  matches,
  object,
  validator,
  type Check,
  isBoolean,
} from './check.js';
import type { SeenMark } from '../app/sessions.js';
import type { TerminalLayout } from '../app/layouts.js';
import { LANGUAGES, type Settings } from '../domain/settings.js';
import type { CollectionSpec } from './collection.js';

const isEnvironment: Check = (v) => {
  if (typeof v !== 'object' || v === null) return 'expected an environment';
  const { kind, distro } = v as Record<string, unknown>;
  if (kind === 'host') return undefined;
  if (kind === 'wsl' && typeof distro === 'string' && parseEnvironment(`wsl:${distro}`)) {
    return undefined;
  }
  return 'expected an environment';
};

export const projectsSpec: CollectionSpec<Project> = {
  name: 'projects',
  version: 1,
  migrations: {},
  validate: validator<Project>(
    object(
      {
        id: isNonEmptyString,
        key: matches(PROJECT_KEY_PATTERN),
        name: isNonEmptyString,
        environment: isEnvironment,
        path: isNonEmptyString,
        baseBranch: isNonEmptyString,
        agentSide: isOneOf([...AGENT_SIDES]),
        createdAt: isNonEmptyString,
      },
      ['baseBranch', 'agentSide'],
    ),
  ),
};

export const ticketsSpec: CollectionSpec<Ticket> = {
  name: 'tickets',
  version: 1,
  migrations: {},
  validate: validator<Ticket>(
    object({
      ref: object({ source: isOneOf(['local']), id: matches(TICKET_CODE_PATTERN) }),
      title: isNonEmptyString,
      body: isString,
      state: isOneOf(['open', 'closed']),
      projectIds: arrayOf(isNonEmptyString, { nonEmpty: true }),
      createdAt: isNonEmptyString,
      updatedAt: isNonEmptyString,
    }),
  ),
};

export const seenSpec: CollectionSpec<SeenMark> = {
  name: 'seen',
  version: 1,
  migrations: {},
  validate: validator<SeenMark>(object({ sessionId: isNonEmptyString, seenAt: isNonEmptyString })),
};

export const instancesSpec: CollectionSpec<Instance> = {
  name: 'instances',
  version: 1,
  migrations: {},
  validate: validator<Instance>(
    object(
      {
        id: isNonEmptyString,
        projectIds: arrayOf(isNonEmptyString),
        ticket: object({ source: isOneOf(['local']), id: matches(TICKET_CODE_PATTERN) }),
        sessionIds: arrayOf(isNonEmptyString),
        environment: isEnvironment,
        cwd: isNonEmptyString,
        state: isOneOf(['active', 'sleeping', 'archived']),
        createdAt: isNonEmptyString,
        lastSeenAt: isNonEmptyString,
        folders: arrayOf(
          object(
            {
              projectId: isNonEmptyString,
              path: isNonEmptyString,
              worktree: isBoolean,
              branch: isNonEmptyString,
            },
            ['branch'],
          ),
        ),
      },
      ['ticket', 'folders'],
    ),
  ),
};

export const verifiedSpec: CollectionSpec<VerifiedVersion> = {
  name: 'verified',
  version: 1,
  migrations: {},
  validate: validator<VerifiedVersion>(
    object({ side: isNonEmptyString, version: isNonEmptyString, at: isNonEmptyString }),
  ),
};

/** How each instance's terminals are arranged in the desktop app. */
export const layoutsSpec: CollectionSpec<TerminalLayout> = {
  name: 'layouts',
  version: 1,
  migrations: {},
  validate: validator<TerminalLayout>(
    object(
      {
        instanceId: isNonEmptyString,
        shells: arrayOf(
          object(
            {
              id: isNonEmptyString,
              cwd: isNonEmptyString,
              environment: isEnvironment,
              tail: isString,
            },
            ['tail'],
          ),
        ),
        active: isNonEmptyString,
        pinned: isNonEmptyString,
        sessionOpen: isBoolean,
      },
      ['pinned'],
    ),
  ),
};

export const settingsSpec: CollectionSpec<Settings> = {
  name: 'settings',
  version: 1,
  migrations: {},
  validate: validator<Settings>(object({ language: isOneOf([...LANGUAGES]) })),
};
