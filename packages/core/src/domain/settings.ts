/** Languages of the prompts Dranops writes on its own. */
export const LANGUAGES = ['en', 'fr'] as const;

export type Language = (typeof LANGUAGES)[number];

export function parseLanguage(text: string): Language | undefined {
  return LANGUAGES.find((l) => l === text.toLowerCase());
}

/** The user's choices; stored as a single record. */
export interface Settings {
  readonly language: Language;
}

export const DEFAULT_SETTINGS: Settings = { language: 'en' };
