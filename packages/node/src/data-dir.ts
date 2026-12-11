import os from 'node:os';
import path from 'node:path';

/** `DRANOPS_DATA_DIR` when set, otherwise `.dranops` in the user's home. */
export function resolveDataDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = os.homedir(),
): string {
  const fromEnv = env.DRANOPS_DATA_DIR?.trim();
  return fromEnv ? path.resolve(fromEnv) : path.join(home, '.dranops');
}
