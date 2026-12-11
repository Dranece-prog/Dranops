/**
 * Where a project lives and where commands run: the host system itself, or a
 * WSL distribution seen from a Windows host.
 */
export type Environment =
  { readonly kind: 'host' } | { readonly kind: 'wsl'; readonly distro: string };

export const HOST: Environment = { kind: 'host' };

export function wsl(distro: string): Environment {
  return { kind: 'wsl', distro };
}

/** Stable text form, used in the store and on the command line: `host` or `wsl:<distro>`. */
export function formatEnvironment(env: Environment): string {
  return env.kind === 'host' ? 'host' : `wsl:${env.distro}`;
}

export function parseEnvironment(text: string): Environment | undefined {
  if (text === 'host') return HOST;
  const match = /^wsl:(.+)$/.exec(text);
  // Distribution names never contain path separators or whitespace.
  if (match?.[1] !== undefined && !/[\s\\/]/.test(match[1])) return wsl(match[1]);
  return undefined;
}

/** Distribution names are case-insensitive for Windows (wsl.exe, UNC paths). */
export function sameEnvironment(a: Environment, b: Environment): boolean {
  return formatEnvironment(a).toLowerCase() === formatEnvironment(b).toLowerCase();
}
