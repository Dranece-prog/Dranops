import { describe, expect, it } from 'vitest';

import { InputGate, READY_TIMEOUT_MS, unsentInput } from './input-gate.js';

function setup() {
  const sent: string[] = [];
  const failures: number[] = [];
  let timeout: (() => void) | undefined;
  const gate = new InputGate({
    send: (data) => sent.push(data),
    failed: (seconds) => failures.push(seconds),
    timers: {
      set: (run) => {
        timeout = run;
        return run;
      },
      clear: () => {
        timeout = undefined;
      },
    },
  });
  return { gate, sent, failures, fire: () => timeout?.() };
}

describe('InputGate', () => {
  it('holds what is written before the prompt is ready, then sends it in order', () => {
    const { gate, sent } = setup();
    gate.write('fix ');
    gate.write('it');
    expect(sent).toEqual([]);
    gate.ready();
    expect(sent).toEqual(['fix it']);
    gate.write('\r');
    expect(sent).toEqual(['fix it', '\r']);
  });

  it('lets an interruption through at once', () => {
    const { gate, sent } = setup();
    gate.write('abc');
    gate.write('\x03');
    expect(sent).toEqual(['\x03']);
  });

  it('says so, and drops what it held, when the prompt is not ready in time', () => {
    const { gate, sent, failures, fire } = setup();
    gate.write('lost');
    fire();
    expect(failures).toEqual([READY_TIMEOUT_MS / 1000]);
    expect(sent).toEqual([]);
    gate.ready();
    expect(sent).toEqual([]);
  });

  it('starts its clock on the first held write only', () => {
    const { gate, failures, fire } = setup();
    fire();
    expect(failures).toEqual([]);
    gate.ready();
    gate.write('x');
    fire();
    expect(failures).toEqual([]);
  });
});

describe('unsentInput', () => {
  it('says the user has typed something they have not sent, until they send or clear it', () => {
    expect(unsentInput(false, 'fix the')).toBe(true);
    expect(unsentInput(true, ' cart')).toBe(true);
    expect(unsentInput(true, '\r')).toBe(false);
    expect(unsentInput(false, 'fix it\r')).toBe(false);
    // Ctrl+C and Ctrl+U clear the line.
    expect(unsentInput(true, '\x03')).toBe(false);
    expect(unsentInput(true, '\x15')).toBe(false);
    expect(unsentInput(false, '\rnext')).toBe(true);
  });

  it('does not count what the terminal reports by itself, nor keys that type nothing', () => {
    // Focus in and out, an arrow, a mouse report, backspace.
    for (const data of ['\x1b[I', '\x1b[O', '\x1b[A', '\x1bOA', '\x1b[<0;10;5M', '\x7f', '\x1b']) {
      expect(unsentInput(false, data)).toBe(false);
      expect(unsentInput(true, data)).toBe(true);
    }
  });

  it('counts pasted text as typed, its line ends included', () => {
    expect(unsentInput(false, '\x1b[200~one\rtwo\r\x1b[201~')).toBe(true);
    expect(unsentInput(false, '\x1b[200~one\x1b[201~\r')).toBe(false);
  });
});
