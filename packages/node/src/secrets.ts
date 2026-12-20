// The credential store of the platform, for the secret variables of services.
// On macOS: the keychain; on Linux: the Secret Service (below). On Windows: the Credential Manager, through Windows PowerShell, which
// declares the three advapi32 calls it needs when it runs; nothing native is
// built or shipped. Keys and values go on its standard input, never on a
// command line, where other processes could read them.

import { spawn } from 'node:child_process';

import type { SecretStore } from '@dranops/core';

export interface ProgramOutcome {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}

export type PowerShellRun = (args: readonly string[], input: string) => Promise<ProgramOutcome>;

/** Runs a program with what it is given on its standard input. */
export type ProgramRun = (
  program: string,
  args: readonly string[],
  input: string,
) => Promise<ProgramOutcome>;

/** Marks the answer, whatever else PowerShell prints. */
const ANSWER = 'DRANOPS:';

// Values travel as base64 of their UTF-8 bytes, whatever the console's code page.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DranopsCredentials {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob;
    public int Persist; public int AttributeCount; public IntPtr Attributes;
    public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWriteW(ref CREDENTIAL credential, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr credential);
  const int GENERIC = 1;
  const int LOCAL_MACHINE = 2;
  public static void Write(string target, string secret) {
    byte[] blob = Encoding.Unicode.GetBytes(secret);
    var c = new CREDENTIAL { Type = GENERIC, TargetName = target, Persist = LOCAL_MACHINE,
      UserName = "dranops", CredentialBlobSize = blob.Length,
      CredentialBlob = Marshal.AllocHGlobal(blob.Length) };
    Marshal.Copy(blob, 0, c.CredentialBlob, blob.Length);
    try {
      if (!CredWriteW(ref c, 0)) throw new Exception("CredWrite failed: " + Marshal.GetLastWin32Error());
    } finally { Marshal.FreeHGlobal(c.CredentialBlob); }
  }
  public static string Read(string target) {
    IntPtr p;
    if (!CredReadW(target, GENERIC, 0, out p)) return null;
    try {
      var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      return Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
    } finally { CredFree(p); }
  }
  public static void Delete(string target) { CredDeleteW(target, GENERIC, 0); }
}
'@
$utf8 = [System.Text.Encoding]::UTF8
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$answer = @()
foreach ($item in @($request.items)) {
  switch ($request.op) {
    'read' {
      $value = [DranopsCredentials]::Read($item.key)
      $answer += @{ key = $item.key; value = $(if ($null -eq $value) { $null } else { [Convert]::ToBase64String($utf8.GetBytes($value)) }) }
    }
    'write' { [DranopsCredentials]::Write($item.key, $utf8.GetString([Convert]::FromBase64String($item.value))) }
    'remove' { [DranopsCredentials]::Delete($item.key) }
  }
}
'${ANSWER}' + (ConvertTo-Json -InputObject @($answer) -Compress)
`;

const ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  Buffer.from(SCRIPT, 'utf16le').toString('base64'),
];

/** A program, with what it is given on its standard input. */
export const runWithInput: ProgramRun = (program, args, input) =>
  new Promise((resolve) => {
    const child = spawn(program, [...args], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (error) => {
      resolve({ code: null, out, err: error.message });
    });
    child.on('close', (code) => {
      resolve({ code, out, err });
    });
    child.stdin.end(input);
  });

/** Windows PowerShell, with what it is given on its standard input. */
export const powerShell: PowerShellRun = (args, input) =>
  runWithInput('powershell.exe', args, input);

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

export function windowsSecretStore(run: PowerShellRun = powerShell): SecretStore {
  const ask = async (
    op: 'read' | 'write' | 'remove',
    items: readonly { key: string; value?: string }[],
  ): Promise<{ key: string; value: string | null }[]> => {
    const { code, out, err } = await run(ARGS, JSON.stringify({ op, items }));
    const line = out.split(/\r?\n/).find((l) => l.startsWith(ANSWER));
    if (code !== 0 || line === undefined) {
      const said = err.split(/\r?\n/).find((l) => l.trim() !== '') ?? `exit code ${String(code)}`;
      throw new Error(`The Windows credential store could not be used: ${said.trim()}`);
    }
    return JSON.parse(line.slice(ANSWER.length)) as { key: string; value: string | null }[];
  };
  return {
    async read(keys) {
      if (keys.length === 0) return new Map();
      const found = await ask(
        'read',
        keys.map((key) => ({ key })),
      );
      return new Map(
        found
          .filter((f): f is { key: string; value: string } => typeof f.value === 'string')
          .map((f) => [f.key, Buffer.from(f.value, 'base64').toString('utf8')]),
      );
    },
    async write(entries) {
      if (entries.length === 0) return;
      await ask(
        'write',
        entries.map((e) => ({ key: e.key, value: b64(e.value) })),
      );
    },
    async remove(keys) {
      if (keys.length === 0) return;
      await ask(
        'remove',
        keys.map((key) => ({ key })),
      );
    },
  };
}

const SECURITY = '/usr/bin/security';
/** The keychain's service name for every secret of Dranops; the key is the account. */
const SERVICE = 'dranops';
/** `security` exits with this when the keychain has no such item. */
const NOT_FOUND = 44;
/** What a key may hold, written between double quotes on a line `security -i` reads. */
const QUOTABLE = /^[\w./:-]+$/;

/**
 * The macOS keychain, through the system's `security` tool: nothing native is
 * built or shipped. A value is written on the tool's standard input, never on
 * a command line, and as base64 of its UTF-8 bytes, which the tool prints back
 * as it was given; keys, which are not secret, go on its command line to read.
 */
export function keychainSecretStore(run: ProgramRun = runWithInput): SecretStore {
  const failed = (outcome: ProgramOutcome): Error => {
    const said =
      [outcome.err, outcome.out]
        .flatMap((text) => text.split(/\r?\n/))
        .find((l) => l.trim() !== '') ?? `exit code ${String(outcome.code)}`;
    return new Error(`The macOS keychain could not be used: ${said.trim()}`);
  };
  return {
    async read(keys) {
      const found = new Map<string, string>();
      for (const key of keys) {
        const outcome = await run(
          SECURITY,
          ['find-generic-password', '-s', SERVICE, '-a', key, '-w'],
          '',
        );
        if (outcome.code === NOT_FOUND) continue;
        if (outcome.code !== 0) throw failed(outcome);
        found.set(key, Buffer.from(outcome.out.trim(), 'base64').toString('utf8'));
      }
      return found;
    },
    async write(entries) {
      if (entries.length === 0) return;
      for (const e of entries) {
        if (!QUOTABLE.test(e.key)) throw new Error(`Not a key the keychain can hold: ${e.key}`);
      }
      const lines = entries.map(
        (e) =>
          `add-generic-password -U -s "${SERVICE}" -a "${e.key}" -l "Dranops" -w ${b64(e.value)}\n`,
      );
      const outcome = await run(SECURITY, ['-i'], lines.join(''));
      // In this mode the tool goes on after a failed line: what it says is the failure.
      if (outcome.code !== 0 || outcome.err.trim() !== '') throw failed(outcome);
    },
    async remove(keys) {
      for (const key of keys) {
        const outcome = await run(
          SECURITY,
          ['delete-generic-password', '-s', SERVICE, '-a', key],
          '',
        );
        if (outcome.code !== 0 && outcome.code !== NOT_FOUND) throw failed(outcome);
      }
    },
  };
}

/**
 * The Secret Service of a Linux desktop (GNOME Keyring, KWallet), through
 * `secret-tool`. A value goes on its standard input as base64 of its UTF-8
 * bytes, never on a command line; keys, which are not secret, go on it.
 */
export function secretToolStore(run: ProgramRun = runWithInput): SecretStore {
  const failed = (outcome: ProgramOutcome): Error => {
    const said =
      [outcome.err, outcome.out]
        .flatMap((text) => text.split(/\r?\n/))
        .find((l) => l.trim() !== '') ?? `exit code ${String(outcome.code)}`;
    return new Error(
      `Secret variables on Linux need secret-tool (package libsecret-tools) and a running secret service: ${said.trim()}`,
    );
  };
  const attributes = (key: string) => ['service', SERVICE, 'key', key];
  return {
    async read(keys) {
      const found = new Map<string, string>();
      for (const key of keys) {
        const outcome = await run('secret-tool', ['lookup', ...attributes(key)], '');
        if (outcome.code === null) throw failed(outcome);
        // Not found: exit code 1 and nothing printed.
        if (outcome.code !== 0 && outcome.out === '' && outcome.err.trim() === '') continue;
        if (outcome.code !== 0) throw failed(outcome);
        found.set(key, Buffer.from(outcome.out.trim(), 'base64').toString('utf8'));
      }
      return found;
    },
    async write(entries) {
      for (const e of entries) {
        const outcome = await run(
          'secret-tool',
          ['store', '--label=Dranops', ...attributes(e.key)],
          b64(e.value),
        );
        if (outcome.code !== 0) throw failed(outcome);
      }
    },
    async remove(keys) {
      for (const key of keys) {
        const outcome = await run('secret-tool', ['clear', ...attributes(key)], '');
        if (outcome.code === null) throw failed(outcome);
      }
    },
  };
}

const unavailable = (): Promise<never> =>
  Promise.reject(new Error('Secret variables have no credential store on this platform.'));

/** The credential store of this platform. */
export function platformSecretStore(): SecretStore {
  if (process.platform === 'win32') return windowsSecretStore();
  if (process.platform === 'darwin') return keychainSecretStore();
  if (process.platform === 'linux') return secretToolStore();
  return { read: unavailable, write: unavailable, remove: unavailable };
}
