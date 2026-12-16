import type { Appearance } from './appearance.js';
import type { Environment } from './environment.js';

/** Languages of the prompts Dranops writes on its own. */
export const LANGUAGES = ['en', 'fr'] as const;

export type Language = (typeof LANGUAGES)[number];

export function parseLanguage(text: string): Language | undefined {
  return LANGUAGES.find((l) => l === text.toLowerCase());
}

/**
 * The folder support sessions are cloned from: a git repository on the host
 * or in a distribution, and the command that prepares each clone.
 */
export interface SupportTemplate {
  readonly path: string;
  readonly environment: Environment;
  /** Run in each new clone, in the session's terminal, before the agent starts. */
  readonly prepare?: string;
}

/** The user's choices; stored as a single record. */
export interface Settings {
  readonly language: Language;
  readonly supportTemplate?: SupportTemplate;
  /** How often the desktop app reads the quotas with a probe; never when absent. */
  readonly quotaProbeMinutes?: number;
  /** How the desktop app looks; its defaults when absent. */
  readonly appearance?: Appearance;
  /** Set once the user asked the desktop app's welcome not to show again. */
  readonly welcomeDismissed?: boolean;
}

/** A probe uses the plan: never more often than this. */
export const MIN_QUOTA_PROBE_MINUTES = 15;

export const DEFAULT_SETTINGS: Settings = { language: 'en' };
