import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  execRunner,
  hostGit,
  parseMerged,
  parseRefs,
  parseStatus,
  parseWorktrees,
  wslGit,
  type Runner,
} from './git.js';

/** A fake git answering from a table of `args joined by space` → stdout. */
function fakeGit(answers: Record<string, string>): Runner {
  return (_program, args) => Promise.resolve(answers[args.join(' ')]);
}

describe('hostGit', () => {
  it('normalises the repository root to the platform form', async () => {
    const git = hostGit(fakeGit({ '-C x rev-parse --show-toplevel': 'C:/work/app\n' }));
    await expect(git.root('x')).resolves.toBe(path.resolve('C:/work/app'));
  });

  it('reports no root outside a repository', async () => {
    await expect(hostGit(fakeGit({})).root('x')).resolves.toBeUndefined();
  });

  it("prefers origin's default branch", async () => {
    const git = hostGit(
      fakeGit({
        '-C r symbolic-ref --quiet --short refs/remotes/origin/HEAD': 'origin/develop\n',
        '-C r rev-parse --verify --quiet refs/heads/main': 'abc\n',
      }),
    );
    await expect(git.baseBranch('r')).resolves.toBe('develop');
  });

  it('falls back to a local main, then master, then nothing', async () => {
    const master = hostGit(fakeGit({ '-C r rev-parse --verify --quiet refs/heads/master': 'a\n' }));
    await expect(master.baseBranch('r')).resolves.toBe('master');
    await expect(hostGit(fakeGit({})).baseBranch('r')).resolves.toBeUndefined();
  });
});

const REFS_FORMAT = '%(refname)%09%(upstream:track,nobracket)';

describe('parseStatus', () => {
  it('counts tracked changes and untracked files apart', () => {
    expect(
      parseStatus(' M a.ts\r\nA  b.ts\n?? notes.txt\n?? tmp/\nR  old.ts -> new.ts\n\n'),
    ).toEqual({
      tracked: 3,
      untracked: 2,
    });
    expect(parseStatus('')).toEqual({ tracked: 0, untracked: 0 });
  });
});

describe('parseRefs', () => {
  it('merges local and origin branches and reads how far behind they are', () => {
    const out = [
      'refs/heads/feat/API-1_x\tbehind 2',
      'refs/heads/main\t',
      'refs/heads/old\tgone',
      'refs/heads/mixed\tahead 1, behind 4',
      'refs/remotes/origin/HEAD\t',
      'refs/remotes/origin/feat/API-1_x\t',
      'refs/remotes/origin/fix/API-2_y\t',
      'refs/remotes/origin/main\t',
      '',
    ].join('\n');
    expect(parseRefs(out)).toEqual([
      { name: 'feat/API-1_x', local: true, remote: true, behind: 2 },
      { name: 'main', local: true, remote: true },
      { name: 'old', local: true, remote: false },
      { name: 'mixed', local: true, remote: false, behind: 4 },
      { name: 'fix/API-2_y', local: false, remote: true },
    ]);
  });
});

describe('hostGit state', () => {
  const FETCH_AT = Date.parse('2026-01-10T11:00:00.000Z');
  const answers: Record<string, string> = {
    '-C r symbolic-ref --quiet --short HEAD': 'feat/API-1_x\n',
    '-C r status --porcelain=v1': ' M src/a.ts\nA  b.ts\n?? notes.txt\n',
    [`-C r for-each-ref --format=${REFS_FORMAT} refs/heads refs/remotes/origin`]:
      'refs/heads/feat/API-1_x\tbehind 2\nrefs/heads/main\t\nrefs/remotes/origin/main\t\nrefs/remotes/origin/fix/API-2_y\t\n',
    '-C r remote': 'origin\n',
    '-C r worktree list --porcelain':
      'worktree C:/r\nHEAD 1\nbranch refs/heads/feat/API-1_x\n\nworktree C:/w/one\nHEAD 2\nbranch refs/heads/main\n',
    '-C r rev-parse --git-path FETCH_HEAD --git-path logs/refs/remotes/origin/HEAD':
      '.git/FETCH_HEAD\n.git/logs/refs/remotes/origin/HEAD\n',
    '-C r symbolic-ref --quiet --short refs/remotes/origin/HEAD': 'origin/main\n',
  };

  it('puts what git says into one state, with the time of the newest fetch', async () => {
    const asked: string[][] = [];
    const git = hostGit(fakeGit(answers), (paths) => {
      asked.push([...paths]);
      return Promise.resolve([FETCH_AT, FETCH_AT - 5000]);
    });
    await expect(git.state('r')).resolves.toEqual({
      current: 'feat/API-1_x',
      tracked: 2,
      untracked: 1,
      baseBranch: 'main',
      hasRemote: true,
      branches: [
        { name: 'feat/API-1_x', local: true, remote: false, behind: 2 },
        { name: 'main', local: true, remote: true },
        { name: 'fix/API-2_y', local: false, remote: true },
      ],
      fetchedAt: '2026-01-10T11:00:00.000Z',
      worktrees: [{ path: path.resolve('C:/w/one'), branch: 'main' }],
    });
    expect(asked).toEqual([
      [
        path.resolve('r', '.git/FETCH_HEAD'),
        path.resolve('r', '.git/logs/refs/remotes/origin/HEAD'),
      ],
    ]);
  });

  it('says never fetched when neither file exists, and no remote without origin', async () => {
    const git = hostGit(fakeGit({ ...answers, '-C r remote': '' }), () => Promise.resolve([]));
    const state = await git.state('r');
    expect(state).toMatchObject({ hasRemote: false });
    expect(state?.fetchedAt).toBeUndefined();
  });

  it('reads a detached HEAD', async () => {
    const detached = { ...answers };
    delete detached['-C r symbolic-ref --quiet --short HEAD'];
    const state = await hostGit(fakeGit(detached), () => Promise.resolve([])).state('r');
    expect(state?.current).toBeUndefined();
  });

  it('gives no state when git cannot read the repository', async () => {
    await expect(hostGit(fakeGit({})).state('r')).resolves.toBeUndefined();
  });
});

describe('changing branch and fetching', () => {
  function recording(fail?: string) {
    const calls: {
      program: string;
      args: readonly string[];
      env?: Record<string, string | undefined>;
    }[] = [];
    const run: Runner = (program, args, options) => {
      calls.push({ program, args, ...(options?.env ? { env: options.env } : {}) });
      if (fail !== undefined) {
        options?.onError?.(fail);
        return Promise.resolve(undefined);
      }
      return Promise.resolve('');
    };
    return { calls, run };
  }

  it('creates, joins and tracks with plain git commands', async () => {
    const { calls, run } = recording();
    const git = hostGit(run);
    await git.switchTo('r', { mode: 'create', name: 'feat/API-1_x', from: 'main' });
    await git.switchTo('r', { mode: 'join', name: 'feat/API-1_x', remoteOnly: false });
    await git.switchTo('r', { mode: 'join', name: 'fix/API-2_y', remoteOnly: true });
    expect(calls.map((c) => c.args.join(' '))).toEqual([
      '-C r switch -c feat/API-1_x main',
      '-C r switch feat/API-1_x',
      '-C r switch -c fix/API-2_y --track origin/fix/API-2_y',
    ]);
  });

  it("says why git refused, in git's own words", async () => {
    const { run } = recording(
      'error: Your local changes would be overwritten by checkout:\n\ta.txt\n',
    );
    await expect(
      hostGit(run).switchTo('r', { mode: 'join', name: 'x', remoteOnly: false }),
    ).resolves.toEqual({
      ok: false,
      error: 'Could not switch to x: error: Your local changes would be overwritten by checkout:',
    });
  });

  it('fetches origin without ever asking for a password', async () => {
    const { calls, run } = recording();
    await expect(hostGit(run).fetch('r')).resolves.toEqual({ ok: true, value: undefined });
    expect(calls[0]?.args).toEqual(['-C', 'r', 'fetch', 'origin']);
    expect(calls[0]?.env?.GIT_TERMINAL_PROMPT).toBe('0');
    const wslCalls = recording();
    await wslGit('Ubuntu', wslCalls.run).fetch('/home/u/app');
    expect(wslCalls.calls[0]).toMatchObject({
      program: 'wsl.exe',
      args: [
        '-d',
        'Ubuntu',
        '-e',
        'env',
        'GIT_TERMINAL_PROMPT=0',
        'git',
        '-C',
        '/home/u/app',
        'fetch',
        'origin',
      ],
    });
  });

  it("reports a failed fetch with git's message", async () => {
    const { run } = recording(
      "fatal: unable to access 'https://example.com/x.git/': Could not resolve host\n",
    );
    await expect(hostGit(run).fetch('r')).resolves.toEqual({
      ok: false,
      error:
        "Could not fetch: fatal: unable to access 'https://example.com/x.git/': Could not resolve host",
    });
  });
});

describe('wslGit state', () => {
  it('reads file times inside the distribution, one call for all files', async () => {
    const calls: string[][] = [];
    const run: Runner = (program, args) => {
      calls.push([program, ...args]);
      const text = args.join(' ');
      if (text.includes('stat -c'))
        return Promise.resolve('1767265200 /home/u/app/.git/FETCH_HEAD\n');
      if (text.endsWith('remote')) return Promise.resolve('origin\n');
      if (text.includes('--git-path'))
        return Promise.resolve('.git/FETCH_HEAD\n.git/logs/refs/remotes/origin/HEAD\n');
      if (text.includes('status')) return Promise.resolve('');
      if (text.includes('for-each-ref')) return Promise.resolve('refs/heads/main\t\n');
      if (text.includes('symbolic-ref --quiet --short HEAD')) return Promise.resolve('main\n');
      return Promise.resolve(undefined);
    };
    const state = await wslGit('Ubuntu', run).state('/home/u/app');
    expect(state?.fetchedAt).toBe('2026-01-01T11:00:00.000Z');
    const stat = calls.filter((c) => c.includes('stat'));
    expect(stat).toEqual([
      [
        'wsl.exe',
        '-d',
        'Ubuntu',
        '-e',
        'stat',
        '-c',
        '%Y %n',
        '/home/u/app/.git/FETCH_HEAD',
        '/home/u/app/.git/logs/refs/remotes/origin/HEAD',
      ],
    ]);
  });
});

describe('parseWorktrees', () => {
  it('reads every worktree with its branch, the project folder first', () => {
    const out = [
      'worktree C:/work/api',
      'HEAD 1111',
      'branch refs/heads/main',
      '',
      'worktree C:/data/worktrees/API/aaaa',
      'HEAD 2222',
      'branch refs/heads/feat/API-2_x',
      '',
      'worktree C:/data/worktrees/API/bbbb',
      'HEAD 3333',
      'detached',
      'prunable gitdir file points to non-existent location',
      '',
    ].join('\n');
    expect(parseWorktrees(out)).toEqual([
      { path: 'C:/work/api', branch: 'main' },
      { path: 'C:/data/worktrees/API/aaaa', branch: 'feat/API-2_x' },
      { path: 'C:/data/worktrees/API/bbbb' },
    ]);
  });
});

describe('worktree commands', () => {
  function recording() {
    const calls: string[] = [];
    const run: Runner = (_program, args) => {
      calls.push(args.join(' '));
      return Promise.resolve('');
    };
    return { calls, run };
  }

  it('removes a support clone inside its distribution, and only from its root', async () => {
    const calls: string[] = [];
    const run: Runner = (_program, args) => {
      calls.push(args.join(' '));
      // rev-parse tells where the repository's top is.
      return Promise.resolve(
        args.includes('rev-parse') ? '/home/u/.dranops/worktrees/support/a1\n' : '',
      );
    };
    const git = wslGit('Ubuntu', run);
    await expect(git.removeClone('/home/u/.dranops/worktrees/support/a1')).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    expect(calls.at(-1)).toBe('-d Ubuntu -e rm -rf -- /home/u/.dranops/worktrees/support/a1');
    calls.length = 0;
    expect((await git.removeClone('/home/u/.dranops/worktrees/support/a1/sub')).ok).toBe(false);
    expect(calls.some((c) => c.includes(' rm '))).toBe(false);
    await git.clone('/home/u/support-kb', '/home/u/.dranops/worktrees/support/b2');
    expect(calls.at(-1)).toBe(
      '-d Ubuntu -e git clone --quiet -- /home/u/support-kb /home/u/.dranops/worktrees/support/b2',
    );
  });

  it('adds a worktree for each kind of plan', async () => {
    const { calls, run } = recording();
    const git = hostGit(run);
    await git.addWorktree('r', 'w', { mode: 'create', name: 'feat/A-1_x', from: 'main' });
    await git.addWorktree('r', 'w', { mode: 'join', name: 'feat/A-1_x', remoteOnly: false });
    await git.addWorktree('r', 'w', { mode: 'join', name: 'fix/A-2', remoteOnly: true });
    await git.addWorktree('r', 'w', { mode: 'detached', from: 'main' });
    expect(calls).toEqual([
      '-C r worktree add -b feat/A-1_x w main',
      '-C r worktree add w feat/A-1_x',
      '-C r worktree add --track -b fix/A-2 w origin/fix/A-2',
      '-C r worktree add --detach w main',
    ]);
  });

  it('removes a worktree, forced only when asked, then prunes', async () => {
    const { calls, run } = recording();
    const git = hostGit(run);
    await git.removeWorktree('r', 'w', false);
    await git.removeWorktree('r', 'w', true);
    expect(calls).toEqual([
      '-C r worktree remove w',
      '-C r worktree prune',
      '-C r worktree remove --force w',
      '-C r worktree prune',
    ]);
  });
});

describe('parseMerged', () => {
  const both = (name: string) => ({ name, local: true, remote: true });
  const out = [
    'refs/heads/feat/A-1\tc1',
    'refs/remotes/origin/feat/A-1\tc1',
    'refs/heads/feat/A-2\tc2',
    'refs/heads/new\ttip',
    'refs/remotes/origin/only-remote\tc3',
  ].join('\n');

  it('keeps branches whose every copy is merged and has moved since the base', () => {
    const branches = [
      both('feat/A-1'),
      // Its copy on origin has commits the base does not.
      both('feat/A-2'),
      // Made from the base and never moved: not done, just started.
      { name: 'new', local: true, remote: false },
      { name: 'only-remote', local: false, remote: true },
    ];
    expect(parseMerged(out, 'tip', branches)).toEqual(['feat/A-1', 'only-remote']);
  });
});

describe('execRunner', () => {
  it('runs a program in the folder it is given', async () => {
    const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'dranops-runner-')));
    try {
      const out = await execRunner(
        process.execPath,
        ['-e', 'process.stdout.write(process.cwd())'],
        {
          cwd: folder,
        },
      );
      expect(out !== undefined ? realpathSync(out) : out).toBe(folder);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
