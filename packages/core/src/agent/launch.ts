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
  /** How hard the agent works on each answer, in the agent CLI's own levels. */
  readonly effort?: string;
  /** A tool-server configuration file to load, as the agent CLI sees its path. */
  readonly mcpConfig?: string;
  /** Extra folders the session may work in (the other projects of a ticket). */
  readonly extraDirs?: readonly string[];
  readonly prompt?: string;
  /** Print the answer and exit instead of opening the interactive interface. */
  readonly nonInteractive?: boolean;
}
