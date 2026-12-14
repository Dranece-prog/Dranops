import type { Environment } from './environment.js';

/** An agent the agent CLI can run, as Dranops reads and writes it. */
export interface AgentDefinition {
  /** Its identity for the agent CLI; unique where it is defined. */
  readonly name: string;
  /** When to use it: the agent CLI chooses agents on this text. */
  readonly description: string;
  /** Its instructions. */
  readonly prompt: string;
  /** The tools it may use; absent, all of the session's. */
  readonly tools?: readonly string[];
  readonly model?: string;
  /** For an agent of a part of a project: that part's folder, relative to the project. */
  readonly folder?: string;
}

/** Where a definition lives: the user's agents of one side, or a project's. */
export type DefinitionPlace =
  | { readonly kind: 'user'; readonly environment: Environment }
  | { readonly kind: 'project'; readonly projectId: string };

/** A definition found on disk. */
export interface KnownAgent {
  readonly place: DefinitionPlace;
  readonly definition: AgentDefinition;
  /** As this machine reads it (a UNC path for a WSL distribution). */
  readonly file: string;
}
