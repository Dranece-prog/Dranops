import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the desktop app listens for its tools: one endpoint per data folder, so
 * a test with its own data folder never meets the user's app. A named pipe on
 * Windows (whose names ignore letter case, like its paths), a Unix socket in the
 * data folder elsewhere, or in the temporary folder when that path is too long.
 */
export function toolEndpoint(
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
  temporary: string = os.tmpdir(),
): string {
  if (platform === 'win32') {
    const folder = path.win32
      .resolve(dataDir)
      .replace(/[\\/]+$/, '')
      .toLowerCase();
    const hash = createHash('sha256').update(folder).digest('hex').slice(0, 12);
    return `\\\\.\\pipe\\dranops-tools-${hash}`;
  }
  const socket = path.posix.join(dataDir, 'tools.sock');
  if (Buffer.byteLength(socket) <= MAX_SOCKET_PATH) return socket;
  // A socket's path is limited (104 bytes on macOS, 108 on Linux): a deep data
  // folder gets one in the temporary folder, still one per data folder.
  const hash = createHash('sha256')
    .update(path.posix.normalize(dataDir))
    .digest('hex')
    .slice(0, 12);
  return path.posix.join(temporary, `dranops-tools-${hash}.sock`);
}

/** The longest socket path both macOS and Linux take, with its final NUL. */
const MAX_SOCKET_PATH = 103;
