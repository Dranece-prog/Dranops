import { describe, expect, it } from 'vitest';

import { ReplayGate } from './replay-gate.js';

describe('ReplayGate', () => {
  it('holds output that arrives before the replay, then drops what the replay holds', () => {
    const written: string[] = [];
    const gate = new ReplayGate((data) => written.push(data));
    gate.data('b', 2);
    gate.data('c', 3);
    expect(written).toEqual([]);
    gate.replay({ text: 'ab', seq: 2, cols: 80, rows: 24 });
    expect(written).toEqual(['ab', 'c']);
    gate.data('d', 4);
    expect(written).toEqual(['ab', 'c', 'd']);
  });

  it('drops a batch it has already written', () => {
    const written: string[] = [];
    const gate = new ReplayGate((data) => written.push(data));
    gate.replay({ text: 'x', seq: 1, cols: 80, rows: 24 });
    gate.data('x', 1);
    gate.data('y', 2);
    gate.data('y', 2);
    expect(written).toEqual(['x', 'y']);
  });

  it('writes nothing for a terminal that is not open', () => {
    const written: string[] = [];
    const gate = new ReplayGate((data) => written.push(data));
    gate.data('late', 5);
    gate.replay(undefined);
    expect(written).toEqual([]);
  });
});
