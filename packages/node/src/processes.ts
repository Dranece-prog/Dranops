import type { ProcessTable } from '@dranops/core';

/** Processes of the machine Dranops runs on. */
export const hostProcesses: ProcessTable = {
  isAlive(pid) {
    try {
      // Signal 0 checks existence without affecting the process.
      process.kill(pid, 0);
      return Promise.resolve(true);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // EPERM: it exists but belongs to someone else.
      if (code === 'EPERM') return Promise.resolve(true);
      return Promise.resolve(code === 'ESRCH' ? false : 'unknown');
    }
  },
};
