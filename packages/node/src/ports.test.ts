import net from 'node:net';

import { describe, expect, it } from 'vitest';

import {
  descendants,
  parseNetstat,
  parseProcessList,
  parseSs,
  portsOf,
  probePort,
  hostTable,
  parseLsof,
} from './ports.js';

const NETSTAT = `
Connexions actives

  Proto  Adresse locale         Adresse distante       État
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1204
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       41424
  TCP    127.0.0.1:52011        127.0.0.1:5173         ESTABLISHED     9000
  TCP    [::]:445               [::]:0                 LISTENING       4
  TCP    [::1]:5173             [::]:0                 LISTENING       41424
`;

const SS = [
  'LISTEN 0      5           127.0.0.1:48732      0.0.0.0:*    users:(("python3",pid=1037,fd=3))',
  'LISTEN 0      511                 *:3000             *:*    users:(("node",pid=2201,fd=19),("node",pid=2202,fd=19))',
  'LISTEN 0      4096    127.0.0.53%lo:53         0.0.0.0:*',
  'LISTEN 0      128             [::1]:8080          [::]:*    users:(("python3",pid=1038,fd=4))',
].join('\n');

describe('parseNetstat', () => {
  it('reads the listening TCP ports and their pid, whatever the language of the headers', () => {
    expect(parseNetstat(NETSTAT)).toEqual([
      { port: 135, pid: 1204 },
      { port: 5173, pid: 41424 },
      { port: 445, pid: 4 },
      { port: 5173, pid: 41424 },
    ]);
  });
});

describe('parseSs', () => {
  it("reads the listening ports of the user's processes, with their name", () => {
    expect(parseSs(SS)).toEqual([
      { port: 48732, pid: 1037, name: 'python3' },
      { port: 3000, pid: 2201, name: 'node' },
      { port: 3000, pid: 2202, name: 'node' },
      { port: 8080, pid: 1038, name: 'python3' },
    ]);
  });
});

describe('parseProcessList', () => {
  it('reads the processes PowerShell lists, one or many', () => {
    expect(
      parseProcessList(
        '[{"ProcessId":4,"ParentProcessId":0,"Name":"System"},{"ProcessId":9,"ParentProcessId":4,"Name":"a.exe"}]',
      ),
    ).toEqual([
      { pid: 4, ppid: 0, name: 'System' },
      { pid: 9, ppid: 4, name: 'a.exe' },
    ]);
    expect(parseProcessList('{"ProcessId":9,"ParentProcessId":4,"Name":"a.exe"}')).toEqual([
      { pid: 9, ppid: 4, name: 'a.exe' },
    ]);
    expect(parseProcessList('not json')).toEqual([]);
  });
});

describe('descendants and portsOf', () => {
  const processes = [
    { pid: 100, ppid: 1, name: 'claude.exe' },
    { pid: 101, ppid: 100, name: 'bash.exe' },
    { pid: 102, ppid: 101, name: 'node.exe' },
    { pid: 200, ppid: 1, name: 'other.exe' },
    { pid: 201, ppid: 200, name: 'node.exe' },
  ];

  it('finds the whole tree under a process, the process included', () => {
    expect([...descendants(processes, 100)].sort()).toEqual([100, 101, 102]);
    expect([...descendants(processes, 999)]).toEqual([999]);
  });

  it('lists the ports a process tree listens on, each once, in order', () => {
    const listening = [
      { port: 5173, pid: 102 },
      { port: 5173, pid: 102 },
      { port: 3000, pid: 102 },
      { port: 8080, pid: 201 },
    ];
    expect(portsOf(listening, processes, 100)).toEqual([3000, 5173]);
    expect(portsOf(listening, processes, 200)).toEqual([8080]);
  });
});

describe('probePort', () => {
  it('finds a port open where something listens, and closed where nothing does', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      expect(await probePort(port)).toBe('open');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    expect(await probePort(port)).toBe('closed');
  });
});

describe('parseLsof', () => {
  it('reads the listening ports of each process, in both address families', () => {
    const out = [
      'p501',
      'cnode',
      'f23',
      'n*:3000',
      'f24',
      'n[::1]:3000',
      'p777',
      'cpostgres',
      'f5',
      'n127.0.0.1:5432',
      '',
    ].join('\n');
    expect(parseLsof(out)).toEqual([
      { port: 3000, pid: 501, name: 'node' },
      { port: 3000, pid: 501, name: 'node' },
      { port: 5432, pid: 777, name: 'postgres' },
    ]);
  });
});

describe('hostTable outside Windows', () => {
  function runner(answers: Record<string, string>) {
    const calls: string[] = [];
    const run = (program: string, args: readonly string[]) => {
      const call = [program, ...args].join(' ');
      calls.push(call);
      return Promise.resolve(answers[program]);
    };
    return { calls, run };
  }
  const PS = '  501     1 node\n  777   501 /usr/local/bin/postgres\n';

  it('reads lsof and ps on macOS', async () => {
    const { calls, run } = runner({ lsof: 'p501\ncnode\nn*:3000\n', ps: PS });
    const table = await hostTable(run, 'darwin');
    expect(calls).toEqual(['lsof -nP -iTCP -sTCP:LISTEN -F pcn', 'ps -A -o pid=,ppid=,comm=']);
    expect(table).toEqual({
      listening: [{ port: 3000, pid: 501, name: 'node' }],
      processes: [
        { pid: 501, ppid: 1, name: 'node' },
        { pid: 777, ppid: 501, name: '/usr/local/bin/postgres' },
      ],
    });
  });

  it('reads ss and ps on Linux', async () => {
    const ss = 'LISTEN 0 511 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=501,fd=20))\n';
    const { calls, run } = runner({ ss, ps: PS });
    const table = await hostTable(run, 'linux');
    expect(calls).toEqual(['ss -ltnpH', 'ps -A -o pid=,ppid=,comm=']);
    expect(table.listening).toEqual([{ port: 3000, pid: 501, name: 'node' }]);
    expect(table.processes).toHaveLength(2);
  });
});

describe.skipIf(process.platform === 'win32')('hostTable on this machine', () => {
  it('finds this process listening on a port it opened', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      const table = await hostTable();
      expect(table.listening).toContainEqual(expect.objectContaining({ port, pid: process.pid }));
      expect(table.processes.some((p) => p.pid === process.pid)).toBe(true);
    } finally {
      server.close();
    }
  });
});
