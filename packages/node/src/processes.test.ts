import { describe, expect, it } from 'vitest';

import { hostProcesses } from './processes.js';

describe('hostProcesses', () => {
  it('sees the current process as alive', async () => {
    await expect(hostProcesses.isAlive(process.pid)).resolves.toBe(true);
  });

  it('sees a pid that cannot exist as gone', async () => {
    await expect(hostProcesses.isAlive(2 ** 30)).resolves.toBe(false);
  });
});
