// Hook run by the agent CLI for each session event: appends one line to
// <data>/events/<session>.jsonl. Usage: node session-event.mjs <data-folder>.
// It prints nothing and always exits 0: it must never disturb the session, and
// printing could be read as a decision on a permission request.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const text = (value) => (typeof value === 'string' && value !== '' ? value : undefined);

function record(input, env) {
  const hook = JSON.parse(input);
  const session = text(hook.session_id);
  // The id becomes a file name.
  if (!session || !/^[A-Za-z0-9-]+$/.test(session)) return;
  const event = {
    session,
    event: text(hook.hook_event_name),
    ts: new Date().toISOString(),
    instance: text(env.DRANOPS_INSTANCE),
    cwd: text(hook.cwd),
    transcript: text(hook.transcript_path),
    tool: text(hook.tool_name),
    toolUseId: text(hook.tool_use_id),
    promptId: text(hook.prompt_id),
    notification: text(hook.notification_type),
    background: Array.isArray(hook.background_tasks) ? hook.background_tasks.length : undefined,
    reason: text(hook.reason),
  };
  const folder = path.join(process.argv[2], 'events');
  mkdirSync(folder, { recursive: true });
  appendFileSync(path.join(folder, `${session}.jsonl`), `${JSON.stringify(event)}\n`);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  try {
    record(input, process.env);
  } catch {
    // Nothing useful can be done from inside a hook.
  }
});
process.on('uncaughtException', () => process.exit(0));
