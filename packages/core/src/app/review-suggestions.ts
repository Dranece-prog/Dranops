// Extra reviews worth proposing for a change, read from its changed paths and
// added lines. A suggestion adds nothing by itself: the user accepts it. The
// patterns are plain, so they over-trigger rather than miss; each says why.

export const SUGGESTED_REVIEWS = ['security', 'performance', 'dead-code'] as const;
export type SuggestedReview = (typeof SUGGESTED_REVIEWS)[number];

export interface ReviewSuggestion {
  readonly review: SuggestedReview;
  readonly reason: string;
}

export interface ChangeSummary {
  /** Changed files, relative to the repository. */
  readonly paths: readonly string[];
  /** The lines the change adds. */
  readonly added: readonly string[];
}

interface PathRule {
  readonly review: SuggestedReview;
  readonly pattern: RegExp;
  /** Why, for a path. */
  readonly what: (path: string) => string;
}

interface LineRule {
  readonly review: SuggestedReview;
  readonly pattern: RegExp;
  readonly reason: string;
}

// A name part of a path: between separators, dots, dashes or underscores.
const part = (words: string) => new RegExp(`(^|[/\\\\._-])(${words})([/\\\\._-]|s?$)`, 'i');

const PATH_RULES: readonly PathRule[] = [
  {
    review: 'security',
    pattern: part('auth|login|oauth|signin|password'),
    what: (p) => `${p} touches authentication`,
  },
  {
    review: 'security',
    pattern: part('session|token|jwt|cookie'),
    what: (p) => `${p} touches sessions or tokens`,
  },
  {
    review: 'security',
    pattern: part('crypto|crypt|cipher|hash'),
    what: (p) => `${p} touches cryptography`,
  },
  {
    review: 'security',
    pattern: part('permissions?|acl|roles?|policy'),
    what: (p) => `${p} touches permissions`,
  },
  {
    review: 'performance',
    pattern: part('migrations?'),
    what: (p) => `${p} is a database migration`,
  },
];

const LINE_RULES: readonly LineRule[] = [
  {
    review: 'security',
    pattern: /\beval\s*\(/,
    reason: 'an added line runs code from a string (eval)',
  },
  {
    review: 'security',
    pattern: /\b(exec|execSync|spawn|system|popen)\s*\(/,
    reason: 'an added line runs a command (exec)',
  },
  {
    review: 'security',
    pattern: /\b(innerHTML|outerHTML|dangerouslySetInnerHTML)\b/,
    reason: 'an added line writes raw HTML (innerHTML)',
  },
  {
    review: 'security',
    pattern: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^"'`]*["'`]\s*\+/i,
    reason: 'an added line builds SQL by concatenation',
  },
  {
    review: 'security',
    pattern: /\b(api[_-]?key|secret|passwd|password|private[_-]?key)\b\s*[:=]\s*["'`]/i,
    reason: 'an added line holds what looks like a secret',
  },
  {
    review: 'performance',
    pattern: /\breadFileSync\s*\(/,
    reason: 'an added line reads a file synchronously',
  },
  {
    review: 'performance',
    pattern: /\bwhile\s*\(\s*true\s*\)/,
    reason: 'an added line loops without end (while (true))',
  },
  {
    review: 'performance',
    pattern: /\bsetInterval\s*\(/,
    reason: 'an added line runs on a timer (setInterval)',
  },
  {
    review: 'dead-code',
    pattern: /\bconsole\.(log|debug)\s*\(/,
    reason: 'an added line logs to the console',
  },
  {
    review: 'dead-code',
    pattern: /^\s*debugger\s*;?\s*$/,
    reason: 'an added line stops in the debugger',
  },
  {
    review: 'dead-code',
    pattern: /^\s*(\/\/|#)\s*(const|let|var|function|return|if|for|import|def|class)\b/,
    reason: 'an added line is code commented out',
  },
  {
    review: 'dead-code',
    pattern: /\b(TODO|FIXME)\b.*\bremove\b/i,
    reason: 'an added line says to remove something later',
  },
];

/** The reviews worth proposing, each once with its first reason, security first. */
export function suggestReviews(change: ChangeSummary): ReviewSuggestion[] {
  const found = new Map<SuggestedReview, string>();
  const note = (review: SuggestedReview, reason: string) => {
    if (!found.has(review)) found.set(review, reason);
  };
  for (const path of change.paths) {
    for (const rule of PATH_RULES) {
      if (rule.pattern.test(path)) note(rule.review, rule.what(path));
    }
  }
  for (const line of change.added) {
    for (const rule of LINE_RULES) {
      if (rule.pattern.test(line)) note(rule.review, rule.reason);
    }
  }
  return SUGGESTED_REVIEWS.flatMap((review) => {
    const reason = found.get(review);
    return reason !== undefined ? [{ review, reason }] : [];
  });
}
