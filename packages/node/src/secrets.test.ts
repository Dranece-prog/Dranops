import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { platformSecretStore, windowsSecretStore, type PowerShellRun } from './secrets.js';

const SECRET = 'fabricated-sécret-42';
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

function fake(
  answer: (request: { op: string; items: { key: string; value?: string }[] }) => unknown,
) {
  const calls: { args: readonly string[]; input: string }[] = [];
  const run: PowerShellRun = (args, input) => {
    calls.push({ args, input });
    const request = JSON.parse(input) as { op: string; items: { key: string; value?: string }[] };
    return Promise.resolve({
      code: 0,
      out: `noise\nDRANOPS:${JSON.stringify(answer(request))}\n`,
      err: '',
    });
  };
  return { calls, store: windowsSecretStore(run) };
}

describe('windowsSecretStore', () => {
  it('sends keys and values on the standard input only, never on the command line', async () => {
    const { calls, store } = fake(() => []);
    await store.write([{ key: 'dranops/service/s1/API_TOKEN', value: SECRET }]);
    const [call] = calls;
    expect(call?.args.join(' ')).not.toContain(SECRET);
    expect(call?.args.join(' ')).not.toContain(b64(SECRET));
    expect(call?.args.join(' ')).not.toContain('API_TOKEN');
    expect(JSON.parse(call?.input ?? '')).toEqual({
      op: 'write',
      items: [{ key: 'dranops/service/s1/API_TOKEN', value: b64(SECRET) }],
    });
  });

  it('reads the values found, and leaves out the keys that have none', async () => {
    const { store } = fake((request) =>
      request.items.map((i) => ({ key: i.key, value: i.key.endsWith('A') ? b64(SECRET) : null })),
    );
    const found = await store.read(['k/A', 'k/B']);
    expect([...found]).toEqual([['k/A', SECRET]]);
  });

  it('asks nothing for no key', async () => {
    const { calls, store } = fake(() => []);
    expect((await store.read([])).size).toBe(0);
    await store.write([]);
    await store.remove([]);
    expect(calls).toEqual([]);
  });

  it('fails with what PowerShell said when it cannot do it', async () => {
    const store = windowsSecretStore(() =>
      Promise.resolve({ code: 1, out: '', err: 'Add-Type : Cannot add type.\r\nmore' }),
    );
    await expect(store.remove(['k'])).rejects.toThrow(
      'The Windows credential store could not be used: Add-Type : Cannot add type.',
    );
  });

  it.runIf(process.platform === 'win32')(
    'writes, reads and removes a secret in the Windows credential store',
    async () => {
      const store = platformSecretStore();
      const key = `dranops-test/${randomUUID()}`;
      try {
        await store.write([{ key, value: SECRET }]);
        expect((await store.read([key])).get(key)).toBe(SECRET);
      } finally {
        await store.remove([key]);
      }
      expect((await store.read([key])).has(key)).toBe(false);
    },
    30_000,
  );
});

describe('platformSecretStore', () => {
  it.runIf(process.platform !== 'win32')(
    'says the platform has no credential store yet',
    async () => {
      await expect(platformSecretStore().read(['k'])).rejects.toThrow(
        'Secret variables need the Windows credential store: this platform has none in Dranops yet.',
      );
    },
  );
});
