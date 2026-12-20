import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  keychainSecretStore,
  secretToolStore,
  platformSecretStore,
  windowsSecretStore,
  type PowerShellRun,
  type ProgramRun,
} from './secrets.js';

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

describe('keychainSecretStore', () => {
  const KEY = 'dranops/service/s1/DB_PASSWORD';

  function keychain(
    answer: (
      args: readonly string[],
      input: string,
    ) => { code: number; out?: string; err?: string },
  ) {
    const calls: { program: string; args: readonly string[]; input: string }[] = [];
    const run: ProgramRun = (program, args, input) => {
      calls.push({ program, args, input });
      const a = answer(args, input);
      return Promise.resolve({ code: a.code, out: a.out ?? '', err: a.err ?? '' });
    };
    return { calls, store: keychainSecretStore(run) };
  }

  it('writes through the standard input of `security`, never with the value on a command line', async () => {
    const { calls, store } = keychain(() => ({ code: 0 }));
    await store.write([{ key: KEY, value: SECRET }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.program).toBe('/usr/bin/security');
    expect(calls[0]?.args).toEqual(['-i']);
    expect(calls[0]?.args.join(' ')).not.toContain(b64(SECRET));
    expect(calls[0]?.input).toBe(
      `add-generic-password -U -s "dranops" -a "${KEY}" -l "Dranops" -w ${b64(SECRET)}\n`,
    );
  });

  it('reads each key, and leaves out the ones the keychain does not hold', async () => {
    const { calls, store } = keychain((args) =>
      args.includes(KEY) ? { code: 0, out: `${b64(SECRET)}\n` } : { code: 44, err: 'not found' },
    );
    const found = await store.read([KEY, 'dranops/service/s1/OTHER']);
    expect([...found]).toEqual([[KEY, SECRET]]);
    expect(calls[0]?.args).toEqual(['find-generic-password', '-s', 'dranops', '-a', KEY, '-w']);
  });

  it('removes each key, one already gone included', async () => {
    const { calls, store } = keychain(() => ({ code: 44 }));
    await store.remove([KEY]);
    expect(calls[0]?.args).toEqual(['delete-generic-password', '-s', 'dranops', '-a', KEY]);
  });

  it('fails with what `security` said, and refuses a key it could not quote', async () => {
    const { store } = keychain(() => ({
      code: 0,
      err: 'security: SecKeychainItemCreateFromContent: User interaction is not allowed.',
    }));
    await expect(store.write([{ key: KEY, value: 'x' }])).rejects.toThrow(
      'The macOS keychain could not be used: security: SecKeychainItemCreateFromContent: User interaction is not allowed.',
    );
    const refused = keychain(() => ({ code: 51, err: 'locked' }));
    await expect(refused.store.read([KEY])).rejects.toThrow(
      'The macOS keychain could not be used: locked',
    );
    await expect(refused.store.write([{ key: 'a "b"', value: 'x' }])).rejects.toThrow(
      'Not a key the keychain can hold: a "b"',
    );
  });
});

describe.runIf(process.platform === 'darwin' && process.env.DRANOPS_KEYCHAIN_TEST === '1')(
  'keychainSecretStore on this Mac',
  () => {
    it('writes, reads back with accents, and removes a fabricated secret', async () => {
      const store = keychainSecretStore();
      const key = `dranops/service/test-${randomUUID()}/VALUE`;
      try {
        await store.write([{ key, value: SECRET }]);
        expect((await store.read([key])).get(key)).toBe(SECRET);
      } finally {
        await store.remove([key]);
      }
      expect((await store.read([key])).has(key)).toBe(false);
    });
  },
);

describe('secretToolStore', () => {
  const KEY = 'dranops/service/s1/DB_PASSWORD';

  function tool(
    answer: (args: readonly string[]) => { code: number | null; out?: string; err?: string },
  ) {
    const calls: { program: string; args: readonly string[]; input: string }[] = [];
    const run: ProgramRun = (program, args, input) => {
      calls.push({ program, args, input });
      const a = answer(args);
      return Promise.resolve({ code: a.code, out: a.out ?? '', err: a.err ?? '' });
    };
    return { calls, store: secretToolStore(run) };
  }

  it('stores a value through the standard input of secret-tool, never on its command line', async () => {
    const { calls, store } = tool(() => ({ code: 0 }));
    await store.write([{ key: KEY, value: SECRET }]);
    expect(calls).toEqual([
      {
        program: 'secret-tool',
        args: ['store', '--label=Dranops', 'service', 'dranops', 'key', KEY],
        input: b64(SECRET),
      },
    ]);
  });

  it('looks each key up, and leaves out the ones the service does not hold', async () => {
    const { calls, store } = tool((args) =>
      args.includes(KEY) ? { code: 0, out: b64(SECRET) } : { code: 1 },
    );
    const found = await store.read([KEY, 'dranops/service/s1/OTHER']);
    expect([...found]).toEqual([[KEY, SECRET]]);
    expect(calls[0]?.args).toEqual(['lookup', 'service', 'dranops', 'key', KEY]);
  });

  it('clears each key', async () => {
    const { calls, store } = tool(() => ({ code: 0 }));
    await store.remove([KEY]);
    expect(calls[0]?.args).toEqual(['clear', 'service', 'dranops', 'key', KEY]);
  });

  it('says what to install when secret-tool is missing, and what it said when it fails', async () => {
    const missing = tool(() => ({ code: null, err: 'spawn secret-tool ENOENT' }));
    await expect(missing.store.write([{ key: KEY, value: 'x' }])).rejects.toThrow(
      'Secret variables on Linux need secret-tool (package libsecret-tools) and a running secret service: spawn secret-tool ENOENT',
    );
    const failing = tool(() => ({ code: 1, err: 'Cannot autolaunch D-Bus without X11 $DISPLAY' }));
    await expect(failing.store.write([{ key: KEY, value: 'x' }])).rejects.toThrow(
      'Secret variables on Linux need secret-tool (package libsecret-tools) and a running secret service: Cannot autolaunch D-Bus without X11 $DISPLAY',
    );
  });
});

describe.runIf(process.platform === 'linux' && process.env.DRANOPS_SECRET_SERVICE_TEST === '1')(
  'secretToolStore on this machine',
  () => {
    it('stores, looks up with accents, and clears a fabricated secret', async () => {
      const store = secretToolStore();
      const key = `dranops/service/test-${randomUUID()}/VALUE`;
      try {
        await store.write([{ key, value: SECRET }]);
        expect((await store.read([key])).get(key)).toBe(SECRET);
      } finally {
        await store.remove([key]);
      }
      expect((await store.read([key])).has(key)).toBe(false);
    }, 30_000);
  },
);
