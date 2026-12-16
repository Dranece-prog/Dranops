import { describe, expect, it } from 'vitest';

import {
  checkText,
  setupChecks,
  setupProblems,
  type SetupCheck,
  type SetupFindings,
} from './setup-check.js';

const HOST_OK = {
  side: 'host',
  agent: { path: 'C:\\tools\\agent.exe', version: '2.1.0' },
  git: 'git version 2.45.0',
  node: { text: '22.3.0', recent: true },
  hooks: { state: 'verified', version: '2.1.0', at: '2026-12-01T10:00:00.000Z' },
} as const;

const FINE: SetupFindings = {
  sides: [HOST_OK],
  stopped: [],
  gh: { found: true, version: '2.60.0', signedIn: true },
  projects: [{ key: 'WEB', path: 'C:\\work\\web', state: 'ok', github: 'example-owner/web-shop' }],
  roles: [],
};

function get(checks: readonly SetupCheck[], area: string, subject: string): SetupCheck {
  const found = checks.find((c) => c.area === area && c.subject === subject);
  if (!found) throw new Error(`no check ${area}/${subject}`);
  return found;
}

function nth(checks: readonly SetupCheck[], index: number): SetupCheck {
  const found = checks[index];
  if (!found) throw new Error(`no check ${String(index)}`);
  return found;
}

describe('setupChecks', () => {
  it('finds nothing to fix on a machine with everything', () => {
    const checks = setupChecks(FINE);
    expect(setupProblems(checks)).toEqual([]);
    expect(checks.map((c) => `${c.area}/${c.subject}`)).toEqual([
      'tools/agent',
      'tools/git',
      'tools/node',
      'tools/hooks',
      'github/gh',
      'projects/WEB',
      'roles/orchestrator',
      'roles/master',
      'roles/project-manager',
      'roles/support',
      'tickets/WEB',
    ]);
    expect(checkText(get(checks, 'tickets', 'WEB'))).toBe(
      'GitHub issues of example-owner/web-shop',
    );
  });

  it('flags a missing gh when a project reads GitHub, and says how to fix it', () => {
    const checks = setupChecks({ ...FINE, gh: { found: false } });
    const gh = get(checks, 'github', 'gh');
    expect(gh.state).toBe('missing');
    expect(gh.code).toBe('gh.missing');
    expect(checkText(gh)).toContain('https://cli.github.com');
    const tickets = get(checks, 'tickets', 'WEB');
    expect(tickets.state).toBe('missing');
    expect(checkText(tickets)).toContain('needs the GitHub CLI');
    expect(setupProblems(checks).map((c) => c.subject)).toEqual(['gh', 'WEB']);
  });

  it('checks the server a Linear or Asana project is read with', () => {
    const tracked = (server: 'connected' | 'signed-out' | 'failed' | 'missing' | 'unknown') =>
      setupChecks({
        ...FINE,
        projects: [
          {
            key: 'API',
            path: 'C:\\work\\api',
            state: 'ok',
            tracker: {
              service: 'linear',
              scope: 'SHOP',
              server,
              folder: 'C:\\data\\ticket-sources',
            },
          },
        ],
      }).filter((c) => c.area === 'tickets');
    const [fine] = tracked('connected');
    expect(fine).toMatchObject({ subject: 'API', state: 'ok', code: 'tickets.tracker' });
    expect(fine && checkText(fine)).toBe('Linear team SHOP, read by the agent CLI');
    const [signedOut] = tracked('signed-out');
    expect(signedOut?.state).toBe('missing');
    expect(signedOut && checkText(signedOut)).toContain('/mcp');
    const [missing] = tracked('missing');
    expect(missing?.code).toBe('tickets.tracker-no-server');
    expect(missing && checkText(missing)).toContain(
      'claude mcp add --scope local --transport http linear https://mcp.linear.app/mcp',
    );
    expect(tracked('failed')[0]?.state).toBe('missing');
    expect(tracked('unknown')[0]?.state).toBe('warn');
    // No line about local tickets only.
    expect(tracked('connected')).toHaveLength(1);
  });

  it('only warns about gh when no project reads GitHub', () => {
    const checks = setupChecks({
      ...FINE,
      gh: { found: false },
      projects: [{ key: 'API', path: 'C:\\work\\api', state: 'ok' }],
    });
    expect(get(checks, 'github', 'gh').state).toBe('warn');
    expect(get(checks, 'tickets', 'local').state).toBe('ok');
    expect(setupProblems(checks)).toEqual([]);
  });

  it('asks to sign in to gh', () => {
    const gh = get(
      setupChecks({ ...FINE, gh: { found: true, version: '2.60.0', signedIn: false } }),
      'github',
      'gh',
    );
    expect(gh.state).toBe('missing');
    expect(checkText(gh)).toContain('gh auth login');
  });

  it('says what each side lacks', () => {
    const checks = setupChecks({
      ...FINE,
      sides: [
        { side: 'host', node: { text: '16.20.0', recent: false }, hooks: { state: 'unknown' } },
        {
          side: 'wsl:Ubuntu-22.04',
          distro: 'Ubuntu-22.04',
          agent: { path: '/home/user/.local/bin/agent' },
          git: 'git version 2.34.1',
          node: { text: '20 (/usr/bin/node)', recent: true },
          hooks: { state: 'never' },
        },
      ],
      stopped: ['Debian'],
    });
    const host = checks.filter((c) => c.side === 'host');
    expect(host.map((c) => [c.subject, c.state])).toEqual([
      ['agent', 'missing'],
      ['git', 'missing'],
      ['node', 'missing'],
      ['hooks', 'warn'],
    ]);
    expect(checkText(nth(host, 0))).toContain('DRANOPS_AGENT_PATH');
    expect(checkText(nth(host, 2))).toContain('the hooks need 18 or later');
    const wsl = checks.filter((c) => c.side === 'wsl:Ubuntu-22.04');
    expect(checkText(nth(wsl, 0))).toBe('version unknown (/home/user/.local/bin/agent)');
    expect(checkText(nth(wsl, 3))).toContain('dranops doctor --verify');
    const stopped = get(checks, 'tools', 'distro');
    expect(stopped.side).toBe('wsl:Debian');
    expect(stopped.state).toBe('warn');
  });

  it('flags a project folder that is gone or not a repository', () => {
    const checks = setupChecks({
      ...FINE,
      projects: [
        { key: 'WEB', path: 'C:\\work\\web', state: 'no-folder' },
        { key: 'API', path: 'C:\\work\\api', state: 'not-git' },
        { key: 'OPS', path: '/home/user/ops', state: 'unreachable' },
      ],
    });
    expect(['WEB', 'API', 'OPS'].map((k) => get(checks, 'projects', k).state)).toEqual([
      'missing',
      'missing',
      'warn',
    ]);
    expect(checkText(get(checks, 'projects', 'API'))).toBe('C:\\work\\api is not a git repository');
  });

  it("warns about a role whose own definition lists tools: Dranops' tools are lost", () => {
    const checks = setupChecks({
      ...FINE,
      roles: [
        { name: 'master', file: 'C:\\Users\\user\\.claude\\agents\\master.md', tools: ['Read'] },
        { name: 'support', file: 'C:\\Users\\user\\.claude\\agents\\support.md', tools: [] },
      ],
    });
    const master = get(checks, 'roles', 'master');
    expect(master.state).toBe('warn');
    expect(checkText(master)).toContain('lists its tools (Read)');
    expect(checkText(master)).toContain('master.md');
    expect(get(checks, 'roles', 'support').code).toBe('role.own');
    expect(get(checks, 'roles', 'orchestrator').code).toBe('role.default');
  });
});
