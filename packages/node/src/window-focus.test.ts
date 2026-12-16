import { describe, expect, it } from 'vitest';

import { bringWindowToFront, focusScript, parseFocusOutput } from './window-focus.js';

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
