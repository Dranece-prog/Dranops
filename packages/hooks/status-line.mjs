// Status line run by the agent CLI: keeps cost, context and rate limits in
// <data>/status/<session>.json, and marks of the running cost in
// <data>/costs/<session>.json, then shows the user's own status line unchanged.
// Usage: node status-line.mjs <data-folder> [<user command, base64>] [<bash>].
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [dataFolder, userCommand, bash] = process.argv.slice(2);

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

const limit = (value) =>
  value && number(value.used_percentage) !== undefined
    ? { used: value.used_percentage, resetsAt: number(value.resets_at) }
    : undefined;

function writeAtomically(target, text) {
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${String(process.pid)}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, target);
}

// A new mark once the one before the last is a quarter of an hour old, else the
// last one moves forward: marks stay that close, and the last is always current.
const MARK_SPACING_MS = 15 * 60 * 1000;

function markCost(session, instance, ts, cost) {
  if (cost === undefined) return;
  const target = path.join(dataFolder, 'costs', `${session}.json`);
  let marks = [];
  try {
    const kept = JSON.parse(readFileSync(target, 'utf8'));
    if (Array.isArray(kept.marks)) marks = kept.marks;
  } catch {
    // No ledger yet, or one that cannot be read: it starts again.
  }
  const last = marks.at(-1);
  if (last && last.costUsd === cost) return;
  const before = marks.at(-2);
  const mark = { ts, costUsd: cost };
  if (before && Date.parse(ts) - Date.parse(before.ts) < MARK_SPACING_MS)
    marks[marks.length - 1] = mark;
  else marks.push(mark);
  writeAtomically(target, JSON.stringify({ session, instance, marks }));
}

function record(input) {
  const status = JSON.parse(input);
  const session = status.session_id;
  if (typeof session !== 'string' || !/^[A-Za-z0-9-]+$/.test(session)) return;
  const kept = {
    session,
    ts: new Date().toISOString(),
    instance: process.env.DRANOPS_INSTANCE || undefined,
    model: status.model?.display_name,
    costUsd: number(status.cost?.total_cost_usd),
    contextPercent: number(status.context_window?.used_percentage),
    fiveHour: limit(status.rate_limits?.five_hour),
    sevenDay: limit(status.rate_limits?.seven_day),
  };
  writeAtomically(path.join(dataFolder, 'status', `${session}.json`), JSON.stringify(kept));
  markCost(session, kept.instance, kept.ts, kept.costUsd);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  try {
    record(input);
  } catch {
    // Keeping the numbers is secondary to showing the user's line.
  }
  if (!userCommand) return;
  const command = Buffer.from(userCommand, 'base64').toString('utf8');
  const options = { input, encoding: 'utf8', timeout: 5000, windowsHide: true };
  const result = bash
    ? spawnSync(bash, ['-c', command], options)
    : spawnSync(command, { ...options, shell: true });
  if (result.stdout) process.stdout.write(result.stdout);
});
process.on('uncaughtException', () => process.exit(0));
