import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { hookScript } from './launch.js';

describe('hookScript', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("finds the hooks package's scripts", () => {
    vi.stubEnv('DRANOPS_HOOKS_DIR', '');
    const file = hookScript('session-event.mjs');
    expect(path.basename(file)).toBe('session-event.mjs');
    expect(existsSync(file)).toBe(true);
  });

  it('takes them beside a bundled command line when DRANOPS_HOOKS_DIR says where', () => {
    const folder = path.resolve('bundle', 'hooks');
    vi.stubEnv('DRANOPS_HOOKS_DIR', folder);
    expect(hookScript('status-line.mjs')).toBe(path.join(folder, 'status-line.mjs'));
  });
});
