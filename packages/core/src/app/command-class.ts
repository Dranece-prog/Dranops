// Whether a proposed command only reads or may change something: a rule over
// its text, used to highlight the commands that write. It is advisory: every
// command needs the user's click whatever it says. A command it does not know
// counts as writing.

export type CommandClass = 'read' | 'write';

/** Commands that only read, whatever their options. */
const READS = new Set([
  'cat',
  'tac',
  'head',
  'tail',
  'less',
  'more',
  'grep',
  'egrep',
  'fgrep',
  'zgrep',
  'zcat',
  'rg',
  'ag',
  'awk',
  'ls',
  'll',
  'find',
  'locate',
  'du',
  'df',
  'free',
  'ps',
  'pgrep',
  'top',
  'htop',
  'uptime',
  'whoami',
  'id',
  'hostname',
  'uname',
  'date',
  'echo',
  'printf',
  'env',
  'printenv',
  'which',
  'type',
  'stat',
  'file',
  'wc',
  'sort',
  'uniq',
  'cut',
  'tr',
  'jq',
  'yq',
  'diff',
  'cmp',
  'journalctl',
  'dmesg',
  'netstat',
  'ss',
  'lsof',
  'ping',
  'dig',
  'nslookup',
  'host',
  'traceroute',
  'tracepath',
  'pwd',
  'true',
  'test',
  'nproc',
  'lscpu',
  'lsblk',
  'mount',
  'getent',
  'openssl',
  'md5sum',
  'sha256sum',
  'base64',
  'xxd',
  'od',
  'strings',
  'column',
  'nl',
  'tree',
  'w',
  'who',
  'last',
  'vmstat',
  'iostat',
  'sar',
  'nc',
  'telnet',
  'select-string',
  'where-object',
  'select-object',
  'sort-object',
  'format-table',
  'format-list',
  'measure-object',
  'out-string',
  'convertto-json',
  'convertfrom-json',
]);

/** Commands whose first argument says whether they read. */
const READING_SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string>>> = {
  systemctl: new Set([
    'status',
    'show',
    'is-active',
    'is-enabled',
    'is-failed',
    'list-units',
    'list-timers',
    'list-unit-files',
    'cat',
  ]),
  service: new Set(['--status-all']),
  docker: new Set([
    'ps',
    'logs',
    'inspect',
    'images',
    'stats',
    'top',
    'version',
    'info',
    'port',
    'diff',
    'history',
  ]),
  podman: new Set(['ps', 'logs', 'inspect', 'images', 'stats', 'top', 'version', 'info']),
  kubectl: new Set([
    'get',
    'describe',
    'logs',
    'top',
    'explain',
    'version',
    'cluster-info',
    'api-resources',
    'auth',
    'events',
  ]),
  git: new Set([
    'log',
    'status',
    'show',
    'diff',
    'rev-parse',
    'blame',
    'ls-files',
    'describe',
    'shortlog',
    'reflog',
    'grep',
  ]),
  npm: new Set(['ls', 'list', 'view', 'outdated', 'audit']),
  pip: new Set(['list', 'show', 'freeze']),
};

/** Clients that run a query: they read unless the query writes. */
const QUERY_CLIENTS = new Set([
  'psql',
  'mysql',
  'mariadb',
  'sqlite3',
  'mongosh',
  'mongo',
  'redis-cli',
  'clickhouse-client',
  'sqlcmd',
]);
const WRITING_QUERY =
  /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|replace|merge|call|vacuum|reindex|flushall|flushdb|del|set|expire|rename|shutdown)\b/i;

/** PowerShell verbs that only read. */
const READING_VERBS = new Set([
  'get',
  'select',
  'test',
  'measure',
  'find',
  'show',
  'format',
  'compare',
  'resolve',
  'search',
  'read',
  'convertto',
  'convertfrom',
  'out',
]);

/** Words that only wrap the command they come before. */
const WRAPPERS = new Set([
  'sudo',
  'time',
  'nohup',
  'nice',
  'timeout',
  'stdbuf',
  'command',
  'exec',
  'doas',
]);

/** Splits on `;`, `&&`, `||`, `|` and line breaks, outside quotes. */
function segments(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | undefined;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i] ?? '';
    if (quote !== undefined) {
      current += c;
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
      continue;
    }
    if (c === ';' || c === '|' || c === '\n' || (c === '&' && command[i + 1] === '&')) {
      parts.push(current);
      current = '';
      if ((c === '&' || c === '|') && command[i + 1] === c) i += 1;
      continue;
    }
    current += c;
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** The words of a segment, quotes removed. */
function words(segment: string): string[] {
  const found = segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  return found.map((w) => w.replace(/^["']|["']$/g, ''));
}

/** Whether the segment sends its output to a file, outside quotes. */
function redirectsToFile(segment: string): boolean {
  const bare = segment.replace(/"[^"]*"|'[^']*'/g, '""');
  for (const match of bare.matchAll(/\d?>>?\s*(&\d|\S+)?/g)) {
    const target = match[1] ?? '';
    if (target.startsWith('&') || target === '/dev/null' || target.toLowerCase() === '$null') {
      continue;
    }
    return true;
  }
  return false;
}

function segmentClass(segment: string): CommandClass {
  if (redirectsToFile(segment)) return 'write';
  const all = words(segment);
  let at = 0;
  while (at < all.length) {
    const word = all[at] ?? '';
    if (WRAPPERS.has(word) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) at += 1;
    else break;
  }
  const program = (all[at] ?? '').split('/').at(-1)?.toLowerCase() ?? '';
  const args = all.slice(at + 1);
  if (program === '') return 'read';
  if (program === 'sed') return args.some((a) => /^-[a-z]*i/.test(a)) ? 'write' : 'read';
  if (program === 'curl') {
    const sends = args.some(
      (a, i) =>
        /^(-d|--data.*|-F|--form|-T|--upload-file|-o|-O|--output)$/.test(a) ||
        ((a === '-X' || a === '--request') && /^(post|put|patch|delete)$/i.test(args[i + 1] ?? '')),
    );
    return sends ? 'write' : 'read';
  }
  if (READS.has(program)) return 'read';
  const subcommands = READING_SUBCOMMANDS[program];
  if (subcommands !== undefined) {
    const sub = args.find((a) => !a.startsWith('-')) ?? args[0] ?? '';
    if (program === 'git' && sub === 'branch') {
      return args.some((a) => /^-[dDmM]$|^--delete$|^--move$/.test(a)) ? 'write' : 'read';
    }
    return subcommands.has(sub.toLowerCase()) ? 'read' : 'write';
  }
  if (QUERY_CLIENTS.has(program)) return WRITING_QUERY.test(args.join(' ')) ? 'write' : 'read';
  const verb = /^([a-z]+)-[a-z]+$/.exec(program)?.[1];
  if (verb !== undefined && READING_VERBS.has(verb)) return 'read';
  return 'write';
}

export function classifyCommand(command: string): CommandClass {
  return segments(command).some((s) => segmentClass(s) === 'write') ? 'write' : 'read';
}
