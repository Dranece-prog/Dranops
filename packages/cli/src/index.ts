import { PROJECT_NAME, formatStatus } from '@dranops/core';

export interface Io {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export const VERSION = '0.0.0';

const HELP = [
  `Usage: ${PROJECT_NAME} [options]`,
  '',
  'Options:',
  '  -v, --version  Print the version',
  '  -h, --help     Print this help',
].join('\n');

/**
 * Entry point, kept free of process globals so it can be tested.
 * Returns the process exit code.
 */
export function run(argv: readonly string[], io: Io): number {
  const [first] = argv;
  if (first === undefined) {
    io.out(formatStatus({ name: PROJECT_NAME, version: VERSION, stage: 'early' }));
    return 0;
  }
  switch (first) {
    case '-v':
    case '--version':
      io.out(VERSION);
      return 0;
    case '-h':
    case '--help':
      io.out(HELP);
      return 0;
    default:
      io.err(`Unknown argument: ${first}`);
      io.err(HELP);
      return 2;
  }
}
