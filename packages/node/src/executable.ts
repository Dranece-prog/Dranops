import { promises as fsp } from 'node:fs';
import path from 'node:path';

export interface ExecutableLookup {
  readonly platform: NodeJS.Platform;
  readonly pathVariable: string;
  readonly isFile: (file: string) => Promise<boolean>;
}

/** How this machine finds programs. */
export const hostLookup = (): ExecutableLookup => ({
  platform: process.platform,
  pathVariable: process.env.PATH ?? '',
  isFile: async (file) => (await fsp.stat(file).catch(() => undefined))?.isFile() === true,
});

/**
 * Absolute path of the agent CLI on the PATH. On Windows only a real `.exe` is
 * returned, since a `.cmd` shim needs a shell that would reinterpret arguments:
 * for an npm shim, the binary it points to inside the package is used.
 */
export async function findAgentExecutable(
  name: string,
  packageBinary: readonly string[],
  lookup: ExecutableLookup = hostLookup(),
): Promise<string | undefined> {
  const windows = lookup.platform === 'win32';
  const flavour = windows ? path.win32 : path.posix;
  const join = (...parts: string[]): string => flavour.join(...parts);
  const folders = lookup.pathVariable.split(windows ? ';' : ':').filter((f) => f !== '');
  for (const folder of folders) {
    if (!windows) {
      const file = join(folder, name);
      if (await lookup.isFile(file)) return file;
      continue;
    }
    const exe = join(folder, `${name}.exe`);
    if (await lookup.isFile(exe)) return exe;
    if (await lookup.isFile(join(folder, `${name}.cmd`))) {
      const behind = join(folder, ...packageBinary);
      if (await lookup.isFile(behind)) return behind;
    }
  }
  return undefined;
}
