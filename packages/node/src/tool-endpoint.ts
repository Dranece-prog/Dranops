import { createHash } from 'node:crypto';
import path from 'node:path';

/**
 * Where the desktop app listens for its tools: one endpoint per data folder, so
 * a test with its own data folder never meets the user's app. A named pipe on
 * Windows (whose names ignore letter case, like its paths), a Unix socket in the
 * data folder elsewhere.
 */
export function toolEndpoint(
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    const folder = path.win32
      .resolve(dataDir)
      .replace(/[\\/]+$/, '')
      .toLowerCase();
    const hash = createHash('sha256').update(folder).digest('hex').slice(0, 12);
    return `\\\\.\\pipe\\dranops-tools-${hash}`;
  }
  return path.join(dataDir, 'tools.sock');
}
