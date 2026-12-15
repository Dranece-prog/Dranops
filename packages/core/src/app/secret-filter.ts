// The secret filter: what a support session sends to the agent goes through it
// first. It masks what looks like a secret and says what it masked. It errs on
// masking: a value it cannot tell from a secret is masked. The masked text
// keeps every line, and the text around each secret, so that the agent can
// still read a log.

export type SecretKind =
  | 'private-key'
  | 'token'
  | 'connection-string'
  | 'authorization'
  | 'cookie'
  | 'password'
  | 'secret'
  | 'high-entropy';

/** One masked secret, for the user to see; it never goes to the agent. */
export interface MaskedSecret {
  readonly kind: SecretKind;
  /** Its line, counted from 1; the first line, for a private key. */
  readonly line: number;
  /** What was masked. */
  readonly text: string;
}

export interface FilterResult {
  readonly text: string;
  readonly masked: readonly MaskedSecret[];
}

/** When two rules find the same text, the first kind here names it. */
const PRIORITY: readonly SecretKind[] = [
  'private-key',
  'token',
  'connection-string',
  'authorization',
  'cookie',
  'password',
  'secret',
  'high-entropy',
];

const mark = (kind: SecretKind) => `[masked:${kind}]`;

interface Found {
  readonly kind: SecretKind;
  readonly start: number;
  readonly end: number;
}

/** Tokens whose prefix says what they are. */
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bnpm_[A-Za-z0-9]{36}/g,
  /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

/** A name followed by `=` or `:`, quoted or not. */
const SETTING = /(["']?)(-{0,2}[A-Za-z_][A-Za-z0-9_.-]*)\1[ \t]*[:=][ \t]*/g;
const PASSWORD_NAME = /passw(?:or)?d|passphrase|pwd|^-*pass$/i;
const SECRET_NAME =
  /secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|session[_-]?id/i;

const CONNECTION = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]+)@/gi;
const AUTHORIZATION =
  /\bauthorization[ \t]*:[ \t]*(?:(?:basic|bearer|token|digest)[ \t]+)?([^\s"']+)/gi;
const BEARER = /\bbearer[ \t]+([A-Za-z0-9._~+/=-]{8,})/gi;
const COOKIE = /\b(set-)?cookie[ \t]*:[ \t]*([^"'\r\n]*)/gi;
/**
 * A run of letters, digits and base64 signs, its parts maybe joined by dots
 * (the parts of a JWT, cut where a terminal dropped its start); measured
 * without the dots.
 */
const CANDIDATE = /[A-Za-z0-9+/_-]+(?:\.[A-Za-z0-9+/_-]+)*={0,2}/g;
const CANDIDATE_LENGTH = 24;

/** The end of a value that is not quoted. */
const VALUE_END = /[\s"';,&)}\]]/;

function isPlaceholder(value: string): boolean {
  return (
    value === '' ||
    /^\*+$/.test(value) ||
    value.startsWith('[masked:') ||
    /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(value)
  );
}

/** Where a setting's value starts and ends, from the first character after its separator. */
function valueAt(line: string, from: number): { start: number; end: number } {
  const quote = line[from];
  if (quote === '"' || quote === "'") {
    const close = line.indexOf(quote, from + 1);
    return { start: from + 1, end: close === -1 ? line.length : close };
  }
  let end = from;
  while (end < line.length && !VALUE_END.test(line[end] ?? '')) end += 1;
  return { start: from, end };
}

function settings(line: string, found: Found[]): void {
  for (const match of line.matchAll(SETTING)) {
    const name = match[2] ?? '';
    const kind: SecretKind | undefined = PASSWORD_NAME.test(name)
      ? 'password'
      : SECRET_NAME.test(name)
        ? 'secret'
        : undefined;
    if (kind === undefined) continue;
    const { start, end } = valueAt(line, match.index + match[0].length);
    const value = line.slice(start, end);
    if (isPlaceholder(value)) continue;
    if (kind === 'secret' && /^\d+$/.test(value)) continue;
    found.push({ kind, start, end });
  }
}

function groups(line: string, pattern: RegExp, kind: SecretKind, found: Found[]): void {
  for (const match of line.matchAll(pattern)) {
    const value = match[match.length - 1];
    if (value === undefined || isPlaceholder(value)) continue;
    const start = match.index + match[0].lastIndexOf(value);
    found.push({ kind, start, end: start + value.length });
  }
}

function cookies(line: string, found: Found[]): void {
  for (const match of line.matchAll(COOKIE)) {
    const setCookie = match[1] !== undefined;
    const body = match[2] ?? '';
    let offset = match.index + match[0].length - body.length;
    const pairs = body.split(';');
    for (const [i, pair] of pairs.entries()) {
      const eq = pair.indexOf('=');
      if (eq !== -1 && (!setCookie || i === 0)) {
        const raw = pair.slice(eq + 1);
        const value = raw.trim();
        if (!isPlaceholder(value)) {
          const start = offset + eq + 1 + raw.indexOf(value);
          found.push({ kind: 'cookie', start, end: start + value.length });
        }
      }
      offset += pair.length + 1;
    }
  }
}

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

const charClass = (c: string) =>
  /[A-Z]/.test(c) ? 'u' : /[a-z]/.test(c) ? 'l' : /\d/.test(c) ? 'd' : '';

/**
 * How often two letters or digits side by side are of different kinds (upper,
 * lower, digit): about two times in three in a random string, about once a
 * word in a name.
 */
function classChanges(text: string): number {
  let pairs = 0;
  let changes = 0;
  for (let i = 1; i < text.length; i += 1) {
    const a = charClass(text[i - 1] ?? '');
    const b = charClass(text[i] ?? '');
    if (a === '' || b === '') continue;
    pairs += 1;
    if (a !== b) changes += 1;
  }
  return pairs === 0 ? 0 : changes / pairs;
}

/** The share of vowels among the letters: about one in three in words, one in five at random. */
function vowelShare(text: string): number {
  const letters = text.match(/[A-Za-z]/g) ?? [];
  const vowels = text.match(/[aeiouAEIOU]/g) ?? [];
  return letters.length === 0 ? 0 : vowels.length / letters.length;
}

/** A name made of words: its kinds change rarely and it reads like words. */
const looksLikeName = (text: string) => classChanges(text) < 0.3 && vowelShare(text) >= 0.3;

function highEntropy(line: string, found: Found[]): void {
  for (const match of line.matchAll(CANDIDATE)) {
    const value = match[0];
    const bare = value.replaceAll('.', '');
    if (bare.length < CANDIDATE_LENGTH) continue;
    // Hashes and ids are written in one case; random secrets mix both.
    if (!/[A-Z]/.test(bare) || !/[a-z]/.test(bare)) continue;
    if (entropy(bare) < 3.5 || looksLikeName(bare)) continue;
    found.push({ kind: 'high-entropy', start: match.index, end: match.index + value.length });
  }
}

/** The secrets on one line, without overlaps, from left to right. */
function lineSecrets(line: string): Found[] {
  const found: Found[] = [];
  for (const pattern of TOKEN_PATTERNS) {
    for (const match of line.matchAll(pattern)) {
      found.push({ kind: 'token', start: match.index, end: match.index + match[0].length });
    }
  }
  groups(line, CONNECTION, 'connection-string', found);
  groups(line, AUTHORIZATION, 'authorization', found);
  groups(line, BEARER, 'authorization', found);
  cookies(line, found);
  settings(line, found);
  highEntropy(line, found);

  const kept: Found[] = [];
  const ranked = [...found].sort(
    (a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind) || a.start - b.start,
  );
  for (const f of ranked) {
    if (f.end <= f.start) continue;
    if (kept.some((k) => f.start < k.end && k.start < f.end)) continue;
    kept.push(f);
  }
  return kept.sort((a, b) => a.start - b.start);
}

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

/** Mask the secrets of a text, and say what was masked. */
export function maskSecrets(text: string): FilterResult {
  const lines = text.split('\n');
  const out: string[] = [];
  const masked: MaskedSecret[] = [];
  let key: { line: number; body: string[] } | undefined;

  const closeKey = () => {
    if (key === undefined) return;
    masked.push({ kind: 'private-key', line: key.line, text: key.body.join('\n') });
    key = undefined;
  };

  for (const [i, full] of lines.entries()) {
    const cr = full.endsWith('\r') ? '\r' : '';
    const line = cr === '' ? full : full.slice(0, -1);
    if (key !== undefined) {
      if (KEY_END.test(line)) {
        out.push(full);
        closeKey();
      } else {
        key.body.push(line);
        out.push(mark('private-key') + cr);
      }
      continue;
    }
    if (KEY_BEGIN.test(line)) {
      key = { line: i + 1, body: [] };
      out.push(full);
      continue;
    }
    const secrets = lineSecrets(line);
    let result = line;
    for (const s of [...secrets].reverse()) {
      result = result.slice(0, s.start) + mark(s.kind) + result.slice(s.end);
    }
    for (const s of secrets)
      masked.push({ kind: s.kind, line: i + 1, text: line.slice(s.start, s.end) });
    out.push(result + cr);
  }
  closeKey();
  masked.sort((a, b) => a.line - b.line);
  return { text: out.join('\n'), masked };
}

/** What goes to the agent: masked while the instance's filter is on, as it is while off. */
export function filterForAgent(
  text: string,
  enabled: boolean,
): FilterResult & { readonly filtered: boolean } {
  if (!enabled) return { text, masked: [], filtered: false };
  return { ...maskSecrets(text), filtered: true };
}
