import { describe, expect, it } from 'vitest';

import { detectCodes, holdsCode, ticketKey } from './ticket.js';

describe('detectCodes', () => {
  it('finds codes in branch names and titles, each once', () => {
    expect(detectCodes('feat/API-12_empty-list')).toEqual(['API-12']);
    expect(detectCodes('API-12 and WEB-3: share the cache (API-12)')).toEqual(['API-12', 'WEB-3']);
    expect(detectCodes('[EXR-40] fix')).toEqual(['EXR-40']);
    expect(detectCodes('fix/cache-API-12')).toEqual(['API-12']);
  });

  it('ignores lower-case words, single letters and codes glued to other text', () => {
    expect(detectCodes('feat/add-12')).toEqual([]);
    expect(detectCodes('A-1 B2-3')).toEqual([]);
    expect(detectCodes('XAPI-12x')).toEqual([]);
  });
});

describe('holdsCode', () => {
  it('matches the exact code in any case', () => {
    expect(holdsCode('feat/api-1_slug', 'API-1')).toBe(true);
    expect(holdsCode('feat/API-12_slug', 'API-1')).toBe(false);
    expect(holdsCode('feat/XAPI-1', 'API-1')).toBe(false);
  });
});

describe('ticketKey', () => {
  it('reads the key of an id', () => {
    expect(ticketKey('EXR-12')).toBe('EXR');
    expect(ticketKey('exr-12')).toBeUndefined();
  });
});
