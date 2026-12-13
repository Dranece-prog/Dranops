import { describe, expect, it } from 'vitest';

import { OutputBuffer } from './output-buffer.js';

describe('OutputBuffer', () => {
  it('replays everything written while under its cap', () => {
    const buffer = new OutputBuffer(100);
    buffer.append('one\r\n');
    buffer.append('two');
    expect(buffer.text()).toBe('one\r\ntwo');
  });

  it('drops the oldest whole lines once over its cap', () => {
    const buffer = new OutputBuffer(12);
    buffer.append('first\r\nsecond\r\n');
    buffer.append('third');
    // The replay starts at a line start, never in the middle of one.
    expect(buffer.text()).toBe('third');
    buffer.append('\r\nfourth');
    expect(buffer.text()).toBe('fourth');
  });

  it('cuts inside a line only when one line alone is over the cap', () => {
    const buffer = new OutputBuffer(5);
    buffer.append('abcdefghij');
    expect(buffer.text()).toBe('fghij');
  });

  it('never splits a character made of two code units', () => {
    const buffer = new OutputBuffer(3);
    buffer.append('a😀bc');
    expect(buffer.text()).toBe('bc');
  });

  it('never starts its replay inside an escape sequence', () => {
    const buffer = new OutputBuffer(6);
    buffer.append('xx\x1b[31mred');
    expect(buffer.text()).toBe('red');
  });

  it('can be emptied', () => {
    const buffer = new OutputBuffer(10);
    buffer.append('text');
    buffer.clear();
    expect(buffer.text()).toBe('');
  });
});
