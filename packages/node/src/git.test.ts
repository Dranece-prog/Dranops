import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { hostGit, type Runner } from './git.js';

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
