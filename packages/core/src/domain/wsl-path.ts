import { HOST, wsl, type Environment } from './environment.js';

/** A WSL location: a distribution and an absolute Linux path in it. */
export interface WslPath {
  readonly distro: string;
  readonly linuxPath: string;
}

// \\wsl.localhost\<distro>\... or the older \\wsl$\<distro>\..., either slash, any case.
const UNC = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]([^\\/]+)(?:[\\/](.*))?$/i;

/** Reads a Windows UNC path into a WSL location; undefined when it is not one. */
export function parseWslUnc(p: string): WslPath | undefined {
  const match = UNC.exec(p);
  const distro = match?.[1];
  if (distro === undefined || /\s/.test(distro)) return undefined;
  const rest = (match?.[2] ?? '')
    .split(/[\\/]+/)
    .filter((part) => part !== '')
    .join('/');
  return { distro, linuxPath: `/${rest}` };
}

/** The UNC path Windows programs use to reach a WSL location. */
export function toWslUnc({ distro, linuxPath }: WslPath): string {
  const rest = linuxPath.split('/').filter((part) => part !== '');
  return `\\\\wsl.localhost\\${distro}${rest.length > 0 ? `\\${rest.join('\\')}` : ''}`;
}

/** A path with the environment its files live in. */
export interface Location {
  readonly environment: Environment;
  readonly path: string;
}

/**
 * Where a path really is: a Windows program working on a WSL project records a
 * UNC path, which designates a Linux path in that distribution.
 */
export function locate(environment: Environment, p: string): Location {
  if (environment.kind === 'host') {
    const inWsl = parseWslUnc(p);
    if (inWsl) return { environment: wsl(inWsl.distro), path: inWsl.linuxPath };
    return { environment: HOST, path: p };
  }
  return { environment, path: p };
}

/**
 * The path a WSL program uses to reach a file on a Windows drive (`C:\\x` →
 * `/mnt/c/x`), with the default mount root; undefined for a path on no drive.
 */
export function toMntPath(windowsPath: string): string | undefined {
  const match = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(windowsPath);
  if (match?.[1] === undefined) return undefined;
  const rest = (match[2] ?? '').split(/[\\/]+/).filter((part) => part !== '');
  return `/mnt/${match[1].toLowerCase()}${rest.length > 0 ? `/${rest.join('/')}` : ''}`;
}
