import { describe, expect, it } from 'vitest';

import {
  bringLinuxWindowToFront,
  bringMacWindowToFront,
  bringWindowToFront,
  focusScript,
  parseFocusOutput,
} from './window-focus.js';

describe('focusScript', () => {
  it('starts from the given process and presses Alt before asking for the front', () => {
    const script = focusScript(4242);
    expect(script).toContain('$p = 4242');
    expect(script.indexOf('keybd_event(0x12')).toBeLessThan(
      script.indexOf('SetForegroundWindow($h)'),
    );
  });

  it('takes only a process id', () => {
    expect(() => focusScript(-1)).toThrow();
    expect(() => focusScript(1.5)).toThrow();
  });
});

describe('parseFocusOutput', () => {
  it('reads the last word the script prints', () => {
    expect(parseFocusOutput('front\r\n')).toBe('front');
    expect(parseFocusOutput('no-window')).toBe('no-window');
    expect(parseFocusOutput('noise\nrefused\n')).toBe('refused');
  });

  it('calls anything else a failure', () => {
    expect(parseFocusOutput(undefined)).toBe('failed');
    expect(parseFocusOutput('')).toBe('failed');
    expect(parseFocusOutput('Exception calling ...')).toBe('failed');
  });
});

describe('bringWindowToFront', () => {
  it('runs the script in Windows PowerShell, without a profile', async () => {
    const calls: { program: string; args: readonly string[] }[] = [];
    const result = await bringWindowToFront(4242, (program, args) => {
      calls.push({ program, args });
      return Promise.resolve('front\n');
    });
    expect(result).toBe('front');
    expect(calls[0]?.program).toBe('powershell.exe');
    expect(calls[0]?.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(calls[0]?.args[3]).toBe(focusScript(4242));
  });
});

describe('bringMacWindowToFront', () => {
  const TABLE = [
    '    1     0 /sbin/launchd',
    '  300     1 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
    '  310   300 login',
    '  320   310 -zsh',
    '  330   320 /opt/homebrew/bin/node',
    '  400     1 /Users/user/Library/Application Support/iTerm2/iTermServer-3.5',
    '  410   400 -zsh',
    '  420   410 claude',
  ].join('\n');

  function mac(answers: Record<string, string | undefined>) {
    const calls: string[] = [];
    const run = (program: string, args: readonly string[]) => {
      const call = [program, ...args].join(' ');
      calls.push(call);
      const key = Object.keys(answers).find((k) => call.startsWith(k));
      return Promise.resolve(key === undefined ? undefined : answers[key]);
    };
    return { calls, run };
  }

  it('follows the parents to the first application, and opens it', async () => {
    const { calls, run } = mac({ 'ps -A': TABLE, open: '' });
    expect(await bringMacWindowToFront(330, run)).toBe('front');
    expect(calls).toEqual([
      'ps -A -o pid=,ppid=,comm=',
      'open -a /System/Applications/Utilities/Terminal.app',
    ]);
  });

  it("asks the session's own TERM_PROGRAM when no parent is an application", async () => {
    const { calls, run } = mac({
      'ps -A': TABLE,
      'ps -E': 'claude --resume TERM=xterm-256color TERM_PROGRAM=iTerm.app HOME=/Users/user',
      open: '',
    });
    expect(await bringMacWindowToFront(420, run)).toBe('front');
    expect(calls.slice(1)).toEqual([
      'ps -E -ww -o command= -p 420',
      'open -b com.googlecode.iterm2',
    ]);
  });

  it('finds no window for a terminal it does not know, and fails when a program does', async () => {
    const unknown = mac({ 'ps -A': TABLE, 'ps -E': 'claude TERM_PROGRAM=Other' });
    expect(await bringMacWindowToFront(420, unknown.run)).toBe('no-window');
    expect(await bringMacWindowToFront(420, mac({}).run)).toBe('failed');
    expect(await bringMacWindowToFront(330, mac({ 'ps -A': TABLE }).run)).toBe('failed');
  });
});

describe('bringLinuxWindowToFront', () => {
  const PS = [
    '    1     0 systemd',
    ' 2000     1 gnome-terminal-server',
    ' 2010  2000 bash',
    ' 2020  2010 node',
  ].join('\n');
  const WINDOWS = [
    '0x03a00003  0 1500   host Files',
    '0x04200007  0 2000   host user@host: ~/work',
  ].join('\n');

  function linux(answers: Record<string, string | undefined>) {
    const calls: string[] = [];
    const run = (program: string, args: readonly string[]) => {
      const call = [program, ...args].join(' ');
      calls.push(call);
      const key = Object.keys(answers).find((k) => call.startsWith(k));
      return Promise.resolve(key === undefined ? undefined : answers[key]);
    };
    return { calls, run };
  }

  it('activates the window of the first parent that has one', async () => {
    const { calls, run } = linux({ 'ps -A': PS, 'wmctrl -lp': WINDOWS, 'wmctrl -ia': '' });
    expect(await bringLinuxWindowToFront(2020, run)).toBe('front');
    expect(calls).toEqual(['ps -A -o pid=,ppid=,comm=', 'wmctrl -lp', 'wmctrl -ia 0x04200007']);
  });

  it('finds no window when no parent has one, as with a terminal of Wayland', async () => {
    const { run } = linux({ 'ps -A': PS, 'wmctrl -lp': '0x03a00003  0 1500   host Files\n' });
    expect(await bringLinuxWindowToFront(2020, run)).toBe('no-window');
  });

  it('fails when the window manager cannot be asked, or refuses', async () => {
    expect(await bringLinuxWindowToFront(2020, linux({ 'ps -A': PS }).run)).toBe('failed');
    expect(
      await bringLinuxWindowToFront(2020, linux({ 'ps -A': PS, 'wmctrl -lp': WINDOWS }).run),
    ).toBe('refused');
  });
});
