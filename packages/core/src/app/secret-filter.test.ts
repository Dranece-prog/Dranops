import { describe, expect, it } from 'vitest';

import { filterForAgent, maskSecrets, type SecretKind } from './secret-filter.js';

// Every secret below is fabricated. Tokens with a well-known prefix are built by
// joining parts, so that no complete token appears as written in this file.

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const HEX = '0123456789abcdef';

/** A fixed pseudo-random string: the same seed gives the same text. */
function random(length: number, seed: number, alphabet = BASE62): string {
  let state = seed;
  let out = '';
  for (let i = 0; i < length; i += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    // The high bits: the low bits of this generator repeat quickly.
    out += alphabet[(state >>> 16) % alphabet.length] ?? '';
  }
  return out;
}

const join = (...parts: string[]) => parts.join('');

/** The kinds masked in a text, in order. */
const kinds = (text: string): SecretKind[] => maskSecrets(text).masked.map((m) => m.kind);
const masked = (text: string): string => maskSecrets(text).text;

describe('secrets that are masked', () => {
  const cases: {
    name: string;
    secret: string;
    line: (secret: string) => string;
    kind: SecretKind;
  }[] = [
    {
      name: 'a password after an equals sign',
      secret: 'hunter2-Blue',
      line: (s) => `password=${s}`,
      kind: 'password',
    },
    {
      name: 'a password in JSON',
      secret: 'correct horse',
      line: (s) => `{"user": "app", "password": "${s}"}`,
      kind: 'password',
    },
    {
      name: 'a password in YAML',
      secret: 'Tr0ub4dor',
      line: (s) => `  db_password: ${s}`,
      kind: 'password',
    },
    {
      name: 'a password with single quotes',
      secret: 'pa ss',
      line: (s) => `PASSWORD='${s}'`,
      kind: 'password',
    },
    {
      name: 'a password in an export',
      secret: 'S3cr3t!',
      line: (s) => `export PGPASSWORD=${s}`,
      kind: 'password',
    },
    {
      name: 'a password in a connection setting list',
      secret: 'xyz123',
      line: (s) => `Server=db.example.com;Database=app;User Id=app;Password=${s};`,
      kind: 'password',
    },
    {
      name: 'a password on a command line',
      secret: 'q1w2e3',
      line: (s) => `mysql -u root --password=${s} app`,
      kind: 'password',
    },
    {
      name: 'a secret setting',
      secret: random(32, 1),
      line: (s) => `CLIENT_SECRET=${s}`,
      kind: 'secret',
    },
    {
      name: 'an API key setting',
      secret: random(24, 2),
      line: (s) => `api_key: "${s}"`,
      kind: 'secret',
    },
    {
      name: 'an access token setting',
      secret: random(20, 3),
      line: (s) => `access_token=${s}&scope=read`,
      kind: 'secret',
    },
    {
      name: 'a bearer header',
      secret: random(40, 4),
      line: (s) => `Authorization: Bearer ${s}`,
      kind: 'authorization',
    },
    {
      name: 'a basic header',
      secret: 'dXNlcjpwYXNzd29yZA==',
      line: (s) => `authorization: Basic ${s}`,
      kind: 'authorization',
    },
    {
      name: 'a bearer word alone',
      secret: random(30, 5),
      line: (s) => `curl -H "bearer ${s}" https://example.com`,
      kind: 'authorization',
    },
    {
      name: 'a cookie header',
      secret: random(26, 6),
      line: (s) => `Cookie: sid=${s}`,
      kind: 'cookie',
    },
    {
      name: 'a set-cookie header',
      secret: random(26, 7),
      line: (s) => `Set-Cookie: session=${s}; Path=/; HttpOnly`,
      kind: 'cookie',
    },
    {
      name: 'a password in a connection string',
      secret: 's3cret',
      line: (s) => `DATABASE_URL=postgres://app:${s}@db.example.com:5432/app`,
      kind: 'connection-string',
    },
    {
      name: 'a password in a broker URL',
      secret: 'guest42',
      line: (s) => `connecting to amqp://worker:${s}@queue.example.com/`,
      kind: 'connection-string',
    },
    {
      name: 'a token with a code-host prefix',
      secret: join('gh', 'p_', random(36, 8)),
      line: (s) => `using ${s} for the clone`,
      kind: 'token',
    },
    {
      name: 'a fine-grained token',
      secret: join('github', '_pat_', random(22, 9), '_', random(59, 10)),
      line: (s) => s,
      kind: 'token',
    },
    {
      name: 'a token of another code host',
      secret: join('gl', 'pat-', random(20, 11)),
      line: (s) => `token ${s}`,
      kind: 'token',
    },
    {
      name: 'a chat bot token',
      secret: join('xo', 'xb-', '1234567890-', random(24, 12)),
      line: (s) => `bot: ${s}`,
      kind: 'token',
    },
    {
      name: 'a cloud access key id',
      secret: join('AK', 'IA', random(16, 13, UPPER_DIGITS)),
      line: (s) => `aws_access_key_id = ${s}`,
      kind: 'token',
    },
    {
      name: 'a cloud API key',
      secret: join('AI', 'za', random(35, 14)),
      line: (s) => `key=${s}`,
      kind: 'token',
    },
    {
      name: 'a model provider key',
      secret: join('sk', '-', random(48, 15)),
      line: (s) => s,
      kind: 'token',
    },
    {
      name: 'a payment key',
      secret: join('sk', '_live_', random(24, 16)),
      line: (s) => `charging with ${s}`,
      kind: 'token',
    },
    {
      name: 'a package registry token',
      secret: join('np', 'm_', random(36, 17)),
      line: (s) => `//registry.example.com/:_authToken=${s}`,
      kind: 'token',
    },
    {
      name: 'a JSON web token',
      secret: join('ey', 'J', random(30, 18), '.', 'ey', 'J', random(40, 19), '.', random(43, 20)),
      line: (s) => `token: ${s}`,
      kind: 'token',
    },
    {
      name: 'a random string in a log',
      secret: random(32, 21),
      line: (s) => `2026-01-01 10:00:00 INFO handshake ${s} accepted`,
      kind: 'high-entropy',
    },
    {
      // A terminal can drop the start of a long line: what is left still goes.
      name: 'a JWT cut before its header ends',
      secret: join(random(4, 60), '.', 'ey', 'J', random(18, 61), '.', random(19, 62)),
      line: (s) => `10:02 job 42 failed       ${s}`,
      kind: 'high-entropy',
    },
    {
      name: 'the last two parts of a JWT',
      secret: join(random(15, 63), '.', random(20, 64)),
      line: (s) => s,
      kind: 'high-entropy',
    },
    {
      name: 'a base64 blob',
      secret: join(random(30, 22), '+/', random(12, 23), '=='),
      line: (s) => `payload ${s}`,
      kind: 'high-entropy',
    },
  ];

  for (const c of cases) {
    it(`masks ${c.name}`, () => {
      const line = c.line(c.secret);
      const result = maskSecrets(line);
      expect(result.text).not.toContain(c.secret);
      expect(result.text).toContain(`[masked:${c.kind}]`);
      expect(result.masked.map((m) => m.kind)).toContain(c.kind);
      expect(result.masked.find((m) => m.kind === c.kind)?.text).toContain(c.secret);
    });
  }
});

describe('random strings without a name or a prefix', () => {
  it('masks 200 random strings of 32 characters', () => {
    const missed: string[] = [];
    for (let seed = 100; seed < 300; seed += 1) {
      const secret = random(32, seed);
      if (maskSecrets(`value ${secret} end`).masked.length === 0) missed.push(secret);
    }
    expect(missed).toEqual([]);
  });

  it('masks a random string with no digit', () => {
    expect(kinds(`id ${random(28, 7, BASE62.slice(0, 52))}`)).toEqual(['high-entropy']);
  });
});

describe('private keys', () => {
  const body = [random(64, 30), random(64, 31), random(64, 32), random(20, 33)];
  const key = (label: string) =>
    [`-----BEGIN ${label}-----`, ...body, `-----END ${label}-----`].join('\n');

  it.each(['RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'PRIVATE KEY', 'EC PRIVATE KEY'])(
    'masks a %s block and keeps its lines',
    (label) => {
      const text = `before\n${key(label)}\nafter`;
      const result = maskSecrets(text);
      expect(result.text.split('\n')).toHaveLength(text.split('\n').length);
      for (const line of body) expect(result.text).not.toContain(line);
      expect(result.text.startsWith('before\n')).toBe(true);
      expect(result.text.endsWith('\nafter')).toBe(true);
      expect(result.masked).toHaveLength(1);
      expect(result.masked[0]).toMatchObject({ kind: 'private-key', line: 2 });
    },
  );

  it('masks a key cut before its end line, to the end of the text', () => {
    const text = ['-----BEGIN OPENSSH PRIVATE KEY-----', body[0], body[1]].join('\n');
    const result = maskSecrets(text);
    expect(result.text).not.toContain(body[0]);
    expect(result.text).not.toContain(body[1]);
    expect(result.text.split('\n')).toHaveLength(3);
  });
});

describe('look-alikes that are kept', () => {
  const kept: { name: string; text: string }[] = [
    { name: 'a sentence about passwords', text: 'Password authentication failed for user "app"' },
    { name: 'a password prompt', text: "app@db.example.com's password:" },
    { name: 'an empty password setting', text: 'password=' },
    { name: 'a masked value', text: 'password=********' },
    { name: 'an already masked value', text: 'password=[masked:password]' },
    { name: 'a URL with a port', text: 'listening on https://example.com:8443/health' },
    { name: 'a URL with a user and no password', text: 'ssh://git@example.com/project-a.git' },
    { name: 'a URL with an empty password', text: 'redis://:@localhost:6379/0' },
    { name: 'a UUID', text: 'request 3f2b8c1e-9a4d-4e6b-8f0a-1c2d3e4f5a6b done' },
    { name: 'a commit hash', text: `commit ${random(40, 40, HEX)}` },
    { name: 'a short hash', text: `HEAD is now at ${random(7, 41, HEX)} fix the build` },
    { name: 'an image digest', text: `sha256:${random(64, 42, HEX)}` },
    { name: 'a file path', text: '/usr/lib/x86_64-linux-gnu/libssl.so.3' },
    { name: 'a Windows path', text: 'C:\\Program Files\\Example\\bin\\tool.exe' },
    {
      name: 'a long identifier',
      text: 'at com.example.service.OrderProcessingServiceImpl.process',
    },
    { name: 'a camel case name', text: 'AbstractSingletonProxyFactoryBean failed' },
    {
      name: 'a logger name with dots',
      text: 'INFO org.example.boot.ExampleApplication.StartupInfoLogger started',
    },
    { name: 'a host name with dots', text: 'resolved orders-worker-7.prod.eu-west-1.example.com' },
    { name: 'a class name with a digit', text: 'class ProductionDeploymentV2ServiceImpl' },
    { name: 'a hyphenated name with digits', text: 'MyService-Production-2024-Deployment started' },
    { name: 'a pod name', text: 'pod api-7d9f8b6c4-x2k9p Running' },
    { name: 'a trace id', text: `trace_id=${random(32, 43, HEX)}` },
    { name: 'a numeric token count setting', text: 'max_tokens=1000' },
    { name: 'a path setting', text: 'export PATH=/usr/local/bin:$PATH' },
    { name: 'a password read from a variable', text: 'PGPASSWORD=$DB_PASSWORD psql' },
    { name: 'a timestamp', text: '2026-01-01T10:00:00.000Z' },
    { name: 'an IP address and port', text: 'connect 192.168.10.20:5432 refused' },
    { name: 'a version string', text: 'openssl 3.0.2-0ubuntu1.15 15 Mar 2022' },
    { name: 'a public key line', text: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 user@example.com` },
    {
      name: 'a certificate',
      text: ['-----BEGIN CERTIFICATE-----', 'MIIB', '-----END CERTIFICATE-----'].join('\n'),
    },
    { name: 'a token count', text: 'used 1532 tokens' },
    { name: 'a token expiry message', text: 'token expired at 10:00' },
    { name: 'a log level and words', text: 'WARN cache miss for key user:42' },
    { name: 'a cookie policy sentence', text: 'cookie consent banner shown' },
    { name: 'a word bearer', text: 'the bearer of this note' },
    { name: 'a key of a dictionary', text: 'key=user_id value=42' },
  ];

  for (const k of kept) {
    it(`keeps ${k.name}`, () => {
      const result = maskSecrets(k.text);
      expect(result.text).toBe(k.text);
      expect(result.masked).toEqual([]);
    });
  }
});

describe('the masked text', () => {
  it('keeps every line, and the text around each secret', () => {
    const token = join('gh', 'p_', random(36, 50));
    const log = [
      '10:00:01 starting worker',
      `10:00:02 env DB_PASSWORD=abc123 TOKEN=${token}`,
      '10:00:03 connected',
      '',
      '10:00:04 done',
    ].join('\n');
    const result = maskSecrets(log);
    const lines = result.text.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe('10:00:01 starting worker');
    expect(lines[1]).toBe('10:00:02 env DB_PASSWORD=[masked:password] TOKEN=[masked:token]');
    expect(lines[2]).toBe('10:00:03 connected');
    expect(lines[3]).toBe('');
  });

  it('keeps Windows line endings', () => {
    const result = maskSecrets('a\r\npassword=xyz\r\nb');
    expect(result.text).toBe('a\r\npassword=[masked:password]\r\nb');
  });

  it('reports each masked secret with its line, in order', () => {
    const result = maskSecrets('ok\npassword=one\nok\nsecret=two');
    expect(result.masked).toEqual([
      { kind: 'password', line: 2, text: 'one' },
      { kind: 'secret', line: 4, text: 'two' },
    ]);
  });

  it('masks a secret matched by two rules once', () => {
    const token = join('gh', 'p_', random(36, 51));
    expect(kinds(`token=${token}`)).toHaveLength(1);
    expect(masked(`token=${token}`)).toBe('token=[masked:token]');
  });

  it('masks every secret on a line', () => {
    expect(masked('user=app password=a1 secret=b2')).toBe(
      'user=app password=[masked:password] secret=[masked:secret]',
    );
  });

  it('gives an empty text back as it is', () => {
    expect(maskSecrets('')).toEqual({ text: '', masked: [] });
  });
});

describe('the toggle', () => {
  const text = 'password=xyz';

  it('masks while the filter is on', () => {
    expect(filterForAgent(text, true)).toEqual({
      text: 'password=[masked:password]',
      masked: [{ kind: 'password', line: 1, text: 'xyz' }],
      filtered: true,
    });
  });

  it('sends the text as it is while the filter is off', () => {
    expect(filterForAgent(text, false)).toEqual({ text, masked: [], filtered: false });
  });
});
