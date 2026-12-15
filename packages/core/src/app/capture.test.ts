import { describe, expect, it } from 'vitest';

import { captureLine, readCapture } from './capture.js';

const ID = 'k3x9a1';

describe('captureLine', () => {
  it('prints a mark before and after the command, with its exit code', () => {
    expect(captureLine('tail -n 20 /var/log/app.log', ID)).toBe(
      `printf '=%s=%s=\\n' DRANOPS-BEGIN ${ID}; tail -n 20 /var/log/app.log; printf '\\n=%s=%s=%s=\\n' DRANOPS-END ${ID} "$?"`,
    );
  });

  it('never holds a whole mark, so the echo of the typed line is not read as one', () => {
    const line = captureLine('echo hi', ID);
    expect(line).not.toContain(`=DRANOPS-BEGIN=${ID}=`);
    expect(line).not.toContain(`=DRANOPS-END=${ID}=`);
  });

  it('keeps a command that ends with a separator or runs in the background valid', () => {
    expect(captureLine('ls;  ', ID)).toContain('; ls; printf');
    expect(captureLine('sleep 5 &', ID)).toContain('; sleep 5 & printf');
    expect(captureLine('a && b', ID)).toContain('; a && b; printf');
  });

  it('in PowerShell: shows the output at once, and gives a native exit code, or 1 for an error', () => {
    const line = captureLine('Get-Content app.log -Tail 20', ID, 'powershell');
    expect(line).toBe(
      `$global:LASTEXITCODE = 0; $dranopsOk = $true; $Error.Clear(); Write-Host ('={0}={1}=' -f 'DRANOPS-BEGIN','${ID}'); try { & { Get-Content app.log -Tail 20 } | Out-Host; $dranopsOk = $Error.Count -eq 0 } catch { $dranopsOk = $false; Write-Host $_ }; $dranopsCode = if ($LASTEXITCODE) { $LASTEXITCODE } elseif ($dranopsOk) { 0 } else { 1 }; Write-Host ''; Write-Host ('={0}={1}={2}=' -f 'DRANOPS-END','${ID}',$dranopsCode)`,
    );
    expect(line).not.toContain(`=DRANOPS-BEGIN=${ID}=`);
    expect(line).not.toContain(`=DRANOPS-END=${ID}=`);
  });

  it('refuses an id that a shell would read', () => {
    expect(() => captureLine('ls', 'a b')).toThrow();
    expect(() => captureLine('ls', '$(id)')).toThrow();
  });
});

describe('readCapture', () => {
  /** A screen as the terminal shows it: the prompt, the typed line, then the output. */
  const screen = (...output: string[]) => [
    'Welcome to app-1',
    `user@app-1:~$ ${captureLine('tail -n 3 worker.log', ID)}`,
    `=DRANOPS-BEGIN=${ID}=`,
    ...output,
  ];

  it('gives the output between the marks and the exit code', () => {
    expect(
      readCapture(
        screen('job 1 done', 'job 2 failed', '', `=DRANOPS-END=${ID}=0=`, 'user@app-1:~$'),
        ID,
      ),
    ).toEqual({ state: 'done', output: 'job 1 done\njob 2 failed', exitCode: 0 });
  });

  it('keeps the output of a command that printed no last line break', () => {
    expect(readCapture(screen('abc', `=DRANOPS-END=${ID}=0=`), ID)).toEqual({
      state: 'done',
      output: 'abc',
      exitCode: 0,
    });
  });

  it('gives an empty output and a failing exit code', () => {
    expect(readCapture(screen('', `=DRANOPS-END=${ID}=1=`), ID)).toEqual({
      state: 'done',
      output: '',
      exitCode: 1,
    });
  });

  it('keeps blank lines inside the output', () => {
    expect(readCapture(screen('a', '', 'b', '', `=DRANOPS-END=${ID}=0=`), ID)).toEqual({
      state: 'done',
      output: 'a\n\nb',
      exitCode: 0,
    });
  });

  it('is still running while the end mark has not come', () => {
    expect(readCapture(screen('line 1', 'line 2'), ID)).toEqual({ state: 'running' });
    expect(readCapture(['user@app-1:~$ '], ID)).toEqual({ state: 'running' });
  });

  it('reads its own marks only, not those of an earlier command', () => {
    const lines = [
      `=DRANOPS-BEGIN=other1=`,
      'old',
      `=DRANOPS-END=other1=0=`,
      ...screen('new', '', `=DRANOPS-END=${ID}=2=`),
    ];
    expect(readCapture(lines, ID)).toEqual({ state: 'done', output: 'new', exitCode: 2 });
  });

  it('says the start was lost when the output outgrew what was kept, never guessing', () => {
    expect(readCapture(['line 9998', 'line 9999', '', `=DRANOPS-END=${ID}=0=`], ID)).toEqual({
      state: 'lost',
      exitCode: 0,
    });
  });
});
