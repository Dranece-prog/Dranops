import { describe, expect, it } from 'vitest';

import { PROJECT_NAME, formatStatus } from './index.js';

describe('formatStatus', () => {
  it('renders name, version and stage on one line', () => {
    expect(formatStatus({ name: PROJECT_NAME, version: '0.0.0', stage: 'early' })).toBe(
      'dranops 0.0.0 (early)',
    );
  });
});
