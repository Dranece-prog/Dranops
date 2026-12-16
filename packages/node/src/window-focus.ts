import type { FocusOutcome } from '@dranops/core';

import { execRunner, type Runner } from './git.js';

const OUTCOMES: readonly FocusOutcome[] = ['front', 'no-window', 'refused', 'failed'];

/**
 * A Windows PowerShell script that follows the parents of a process to the
 * first one with a main window (a console shell owns its window; a shell in
 * Windows Terminal has none, the terminal has it), restores it if minimized,
 * and asks for it to be put in front. Windows refuses that to a process that
 * is not in front itself, unless a key was just pressed: Alt is pressed and
 * released first (docs/validation/v12.md). It prints one word.
 */
export function focusScript(pid: number): string {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Not a process id: ${String(pid)}`);
  const user32 = [
    'SetForegroundWindow(System.IntPtr h)',
    'GetForegroundWindow()',
    'IsIconic(System.IntPtr h)',
    'ShowWindow(System.IntPtr h, int c)',
    'keybd_event(byte k, byte s, uint f, System.UIntPtr e)',
  ];
  const returns = ['bool', 'System.IntPtr', 'bool', 'bool', 'void'];
  const members = user32
    .map((m, i) => `[DllImport("user32.dll")] public static extern ${returns[i] ?? 'void'} ${m};`)
    .join(' ');
  return [
    `Add-Type -Namespace DranopsFocus -Name Win -MemberDefinition '${members}'`,
    '$parents = @{}',
    'Get-CimInstance Win32_Process | ForEach-Object { $parents[[int]$_.ProcessId] = [int]$_.ParentProcessId }',
    `$p = ${String(pid)}`,
    '$h = [IntPtr]::Zero',
    // The desktop shell has a window too: never climb up to it.
    'for ($n = 0; $n -lt 16 -and $p -gt 0 -and $parents.ContainsKey($p); $n++) {',
    '  $proc = Get-Process -Id $p -ErrorAction SilentlyContinue',
    "  if (-not $proc -or $proc.ProcessName -eq 'explorer') { break }",
    '  if ($proc.MainWindowHandle -ne [IntPtr]::Zero) { $h = $proc.MainWindowHandle; break }',
    '  $p = $parents[$p]',
    '}',
    "if ($h -eq [IntPtr]::Zero) { 'no-window'; exit }",
    'if ([DranopsFocus.Win]::IsIconic($h)) { [void][DranopsFocus.Win]::ShowWindow($h, 9) }',
    '[DranopsFocus.Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)',
    '[DranopsFocus.Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)',
    '[void][DranopsFocus.Win]::SetForegroundWindow($h)',
    'Start-Sleep -Milliseconds 200',
    "if ([DranopsFocus.Win]::GetForegroundWindow() -eq $h) { 'front' } else { 'refused' }",
  ].join('\n');
}

/** The script's last word; anything else, or nothing, is a failure. */
export function parseFocusOutput(output: string | undefined): FocusOutcome {
  const last = (output ?? '').trim().split(/\r?\n/).at(-1)?.trim();
  return OUTCOMES.find((o) => o === last) ?? 'failed';
}

/** Brings the window showing a process to the front, on Windows. */
export async function bringWindowToFront(
  pid: number,
  run: Runner = execRunner,
): Promise<FocusOutcome> {
  const output = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', focusScript(pid)],
    { timeoutMs: 20_000 },
  );
  return parseFocusOutput(output);
}
