// The real pseudo-terminal: node-pty, a native module loaded at run time (it is
// never bundled). ConPTY on Windows.

import { createRequire } from 'node:module';

import type { PtyProcess, TerminalSpec } from './pty-host.js';

interface NodePty {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cols: number;
      rows: number;
      cwd: string;
      env: Record<string, string | undefined>;
      useConpty?: boolean;
    },
  ): {
    pid: number;
    onData(listener: (data: string) => void): unknown;
    onExit(listener: (event: { exitCode: number }) => void): unknown;
    write(data: string): void;
    resize(cols: number, rows: number): void;
    kill(): void;
  };
}

let loaded: NodePty | undefined;

export function spawnPty(spec: TerminalSpec): PtyProcess {
  loaded ??= createRequire(import.meta.url)('node-pty') as NodePty;
  const pty = loaded.spawn(spec.file, [...spec.args], {
    name: 'xterm-256color',
    cols: spec.cols,
    rows: spec.rows,
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
  });
  return {
    pid: pty.pid,
    onData: (listener) => {
      pty.onData(listener);
    },
    onExit: (listener) => {
      pty.onExit(listener);
    },
    write: (data) => {
      pty.write(data);
    },
    resize: (cols, rows) => {
      pty.resize(cols, rows);
    },
    kill: () => {
      pty.kill();
    },
  };
}
