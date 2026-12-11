import { describe, expect, it } from 'vitest';

import { sessionSettings, userStatusLine } from './session-settings.js';

const input = {
  node: 'C:\\Program Files\\nodejs\\node.exe',
  eventScript: 'C:\\x\\session-event.mjs',
  statusScript: 'C:\\x\\status-line.mjs',
  dataFolder: "C:\\Users\\o'neil\\.dranops",
};

interface Settings {
  hooks: Record<string, { hooks: { command: string; async?: boolean }[] }[]>;
  statusLine: { command: string };
}

describe('sessionSettings', () => {
  const settings = sessionSettings(input) as Settings;

  it('quotes every path for a POSIX shell, spaces and quotes included', () => {
    expect(settings.hooks.Stop?.[0]?.hooks[0]?.command).toBe(
      `'C:/Program Files/nodejs/node.exe' 'C:/x/session-event.mjs' 'C:/Users/o'\\''neil/.dranops'`,
    );
  });

  it('runs frequent events in the background and blocks on turn and session ends', () => {
    const isAsync = (event: string) => settings.hooks[event]?.[0]?.hooks[0]?.async === true;
    expect(['PreToolUse', 'PostToolUse', 'PermissionRequest'].map(isAsync)).toEqual([
      true,
      true,
      true,
    ]);
    expect(['Stop', 'SessionEnd', 'Notification'].map(isAsync)).toEqual([false, false, false]);
  });

  it("hands the user's status line and shell to our script", () => {
    const withLine = sessionSettings({
      ...input,
      userStatusLine: 'echo "hi $USER"',
      bash: 'C:\\Git\\bin\\bash.exe',
    }) as Settings;
    const encoded = Buffer.from('echo "hi $USER"').toString('base64');
    expect(withLine.statusLine.command.endsWith(`'${encoded}' 'C:/Git/bin/bash.exe'`)).toBe(true);
  });
});

describe('userStatusLine', () => {
  const line = (command: string) => JSON.stringify({ statusLine: { type: 'command', command } });

  it('takes the most specific settings that declare one', () => {
    expect(userStatusLine([line('user'), undefined, '{}'])).toBe('user');
    expect(userStatusLine([line('user'), line('project'), '{ broken'])).toBe('project');
  });

  it('is undefined when there is none', () => {
    expect(userStatusLine([undefined, '{}', '{ broken'])).toBeUndefined();
  });
});
