import type { Role } from '../domain/role.js';
import type { StepPermissions } from '../domain/workflow.js';

/** An agent definition handed to the session at launch, by its name. */
export interface LaunchAgent {
  readonly description: string;
  readonly prompt: string;
  readonly tools?: readonly string[];
  readonly model?: string;
}

/** What Dranops asks an agent CLI to do when it starts or resumes a session. */
export interface LaunchRequest {
  /** `start` creates a session with this id; `resume` reopens it. */
  readonly mode: 'start' | 'resume';
  readonly sessionId: string;
  /** Per-session settings file, when Dranops adds hooks to the session. */
  readonly settingsFile?: string;
  readonly model?: string;
  /** Ask for the agent CLI's cheapest model, whatever its name; `model` wins. */
  readonly cheapestModel?: boolean;
  readonly agent?: string;
  /** Definitions the session would not find in its folders, such as a project's untracked ones in a worktree. */
  readonly agents?: Readonly<Record<string, LaunchAgent>>;
  /** How hard the agent works on each answer, in the agent CLI's own levels. */
  readonly effort?: string;
  /** A tool-server configuration file to load, as the agent CLI sees its path. */
  readonly mcpConfig?: string;
  /** A workflow step's permissions; absent, the user's own settings apply. */
  readonly permissions?: StepPermissions;
  /**
   * The session's role. One that only reads gets no tool that changes a file
   * or runs a command, whatever its definition or `permissions` say.
   */
  readonly role?: Role;
  /** Extra folders the session may work in (the other projects of a ticket). */
  readonly extraDirs?: readonly string[];
  readonly prompt?: string;
  /** Print the answer and exit instead of opening the interactive interface. */
  readonly nonInteractive?: boolean;
}
