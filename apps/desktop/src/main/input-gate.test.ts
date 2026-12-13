import { describe, expect, it } from 'vitest';

import { InputGate, READY_TIMEOUT_MS } from './input-gate.js';

function setup() {
  const sent: string[] = [];
  const failures: string[] = [];
  let timeout: (() => void) | undefined;
  const gate = new InputGate({
    send: (data) => sent.push(data),
    failed: (reason) => failures.push(reason),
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
    expect(failures).toEqual([
      `The session was not ready after ${String(READY_TIMEOUT_MS / 1000)} s: what was typed was not sent.`,
    ]);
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
