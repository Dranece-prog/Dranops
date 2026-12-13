/**
 * Written by the command line into a terminal the desktop app opened, right
 * before the agent CLI starts: what follows on that terminal is the agent's.
 * An OSC sequence that terminals do not act on.
 */
export const AGENT_MARK = '\x1b]6973;dranops-agent\x07';

/** Set to `1` by the desktop app on the command lines it runs in its terminals. */
export const AGENT_MARK_ENV = 'DRANOPS_MARK_AGENT';
