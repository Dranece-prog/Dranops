#!/usr/bin/env node
// Fails if any tracked file or commit message contains a forbidden term.
//
// The list of terms is NEVER committed. It is read from the file named by the
// FORBIDDEN_TERMS_FILE environment variable, or from `.forbidden-terms` at the
// repository root (git-ignored). In CI the file is written from a repository
// secret. Format: one term per line, case-insensitive; blank lines and lines
// starting with `#` are ignored.
//
// Matches are reported by file, line and term number only, so the terms
// themselves never end up in logs.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @param {string} text */
export function parseTerms(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.toLowerCase());
}

/**
 * @param {readonly string[]} terms lower-cased terms
 * @param {string} source label used in reports (file name, commit id)
 * @param {string} text
 * @returns {{ source: string, line: number, term: number }[]}
 */
export function findMatches(terms, source, text) {
  const matches = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lower = (lines[i] ?? '').toLowerCase();
    terms.forEach((term, index) => {
      if (lower.includes(term)) matches.push({ source, line: i + 1, term: index + 1 });
    });
  }
  return matches;
}

/** @param {string[]} args */
function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).trim();
  const listPath = process.env.FORBIDDEN_TERMS_FILE ?? path.join(root, '.forbidden-terms');

  if (!existsSync(listPath)) {
    if (process.env.CI) {
      console.error('forbidden-terms: list file not found; it is required in CI.');
      return 1;
    }
    console.warn('forbidden-terms: no list file found, check skipped (see CLAUDE.md).');
    return 0;
  }

  const terms = parseTerms(readFileSync(listPath, 'utf8'));
  if (terms.length === 0) {
    console.error('forbidden-terms: the list file is empty.');
    return 1;
  }

  /** @type {{ source: string, line: number, term: number }[]} */
  const matches = [];

  for (const file of git(['ls-files', '-z'], root).split('\0').filter(Boolean)) {
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    const buf = readFileSync(full);
    if (buf.includes(0)) continue; // binary
    matches.push(...findMatches(terms, file, buf.toString('utf8')));
  }

  const log = git(['log', '--format=%H%x00%B%x01'], root);
  for (const entry of log.split('\x01')) {
    const [hash, body] = entry.trim().split('\0');
    if (hash && body !== undefined) {
      matches.push(...findMatches(terms, `commit ${hash.slice(0, 12)}`, body));
    }
  }

  if (matches.length > 0) {
    for (const m of matches) console.error(`${m.source}:${m.line}: forbidden term #${m.term}`);
    console.error(`forbidden-terms: ${matches.length} match(es) found.`);
    return 1;
  }
  console.log(`forbidden-terms: OK (${terms.length} terms checked).`);
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) process.exitCode = main();
