// What services need of the machine: where a service runs, whether a port
// answers, who listens on which port on each side, and a check command's exit
// code. The demo starts no process: its ports answer, nobody holds them, and
// its checks pass.

import { spawn } from 'node:child_process';
import os from 'node:os';

import { HOST, type Listener, type SecretStore, type Service } from '@dranops/core';
import {
  distroTable,
  hostTable,
  listenersOf,
  platformSecretStore,
  probePort,
  runningDistros,
} from '@dranops/node';

import type { ServiceProject } from './service-views.js';
import type { ServiceRunnerDeps } from './services.js';
import { serviceProgram, type ServicePlace, type ShellHost } from './shells.js';

/** A check command that runs longer than this has failed. */
const CHECK_TIMEOUT_MS = 15_000;

/** The side and folder of a service: its project's, or the user's home on Windows. */
export function servicePlace(
  service: Service,
  projects: readonly ServiceProject[],
): ServicePlace | undefined {
  if (service.projectId === undefined) {
    return { environment: HOST, cwd: service.cwd ?? os.homedir() };
  }
  const project = projects.find((p) => p.id === service.projectId);
  if (project === undefined) return undefined;
  return { environment: project.environment, cwd: service.cwd ?? project.path };
}

/** Everything listening on a port: on this machine, and on Windows in each running distribution. */
export async function allListeners(): Promise<Listener[]> {
  const [host, distros] = await Promise.all([
    hostTable(),
    process.platform === 'win32' ? runningDistros() : Promise.resolve([]),
  ]);
  const inside = await Promise.all(
    distros.map(async (d) => listenersOf(`wsl:${d}`, await distroTable(d))),
  );
  return [...listenersOf('host', host), ...inside.flat()];
}

/** Runs a check command as its service runs, and gives its exit code. */
export function runCheck(program: {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}): Promise<{ code: number }> {
  return new Promise((resolve) => {
    const child = spawn(program.file, [...program.args], {
      cwd: program.cwd,
      env: { ...process.env, ...program.env },
      stdio: 'ignore',
      windowsHide: true,
      timeout: CHECK_TIMEOUT_MS,
    });
    child.once('error', () => {
      resolve({ code: -1 });
    });
    child.once('exit', (code) => {
      resolve({ code: code ?? -1 });
    });
  });
}

/** The parts of the runner that touch the machine, real or the demo's. */
export function serviceMachine(options: {
  readonly demo: boolean;
  readonly projects: () => Promise<readonly ServiceProject[]>;
  readonly host: () => ShellHost;
}): Pick<ServiceRunnerDeps, 'place' | 'program' | 'secrets' | 'probe' | 'listeners' | 'runCheck'> {
  const program: ServiceRunnerDeps['program'] = (run) => serviceProgram(run, options.host());
  const place: ServiceRunnerDeps['place'] = async (service) =>
    servicePlace(service, await options.projects());
  if (options.demo) {
    const secrets: SecretStore = {
      read: (keys) => Promise.resolve(new Map(keys.map((k) => [k, 'demo-secret']))),
      write: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    };
    return {
      place,
      program,
      secrets,
      probe: () => Promise.resolve('open'),
      listeners: () => Promise.resolve([]),
      runCheck: () => Promise.resolve({ code: 0 }),
    };
  }
  return {
    place,
    program,
    secrets: platformSecretStore(),
    probe: (port) => probePort(port),
    listeners: allListeners,
    runCheck: (service, where, env) => {
      const check = service.health.kind === 'command' ? service.health.command : 'exit 0';
      return runCheck(serviceProgram({ command: check, place: where, env }, options.host()));
    },
  };
}
