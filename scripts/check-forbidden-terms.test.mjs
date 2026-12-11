import { describe, expect, it } from 'vitest';

import { findMatches, parseTerms } from './check-forbidden-terms.mjs';

describe('parseTerms', () => {
  it('drops blank lines and comments and lower-cases terms', () => {
    expect(parseTerms('# comment\n\n  Project-A \r\nexample.com\n')).toEqual([
      'project-a',
      'example.com',
    ]);
  });
});

describe('findMatches', () => {
  it('reports source, line and term number, case-insensitively', () => {
    const terms = parseTerms('project-a\nexample.com');
    expect(findMatches(terms, 'notes.txt', 'ok\nsee PROJECT-A at Example.com')).toEqual([
      { source: 'notes.txt', line: 2, term: 1 },
      { source: 'notes.txt', line: 2, term: 2 },
    ]);
  });

  it('returns nothing when no term is present', () => {
    expect(findMatches(['project-a'], 'a.txt', 'clean text')).toEqual([]);
  });
});
