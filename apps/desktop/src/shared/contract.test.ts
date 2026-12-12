import { describe, expect, it } from 'vitest';

import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type EventChannel,
  type InvokeChannel,
} from './contract.js';

// A channel of the contract left out of the lists does not compile.
type Exhaustive<All, Listed> = [Exclude<All, Listed>] extends [never] ? true : never;
const invokesListed: Exhaustive<InvokeChannel, (typeof INVOKE_CHANNELS)[number]> = true;
const eventsListed: Exhaustive<EventChannel, (typeof EVENT_CHANNELS)[number]> = true;

describe('ipc contract', () => {
  it('lists every channel once, so the preload forwards all of them and nothing else', () => {
    expect([invokesListed, eventsListed]).toEqual([true, true]);
    expect(new Set(INVOKE_CHANNELS).size).toBe(INVOKE_CHANNELS.length);
    expect(new Set(EVENT_CHANNELS).size).toBe(EVENT_CHANNELS.length);
  });
});
