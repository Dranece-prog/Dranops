import { describe, expect, it } from 'vitest';

import {
  agentArguments,
  EFFORT_LEVELS,
  isEffortLevel,
  PROBE_ARGUMENTS,
  trackerReadArguments,
} from './command-line.js';

const ID = '00000000-0000-4000-8000-000000000001';

describe('agentArguments', () => {
  it('starts a session with an assigned id and nothing else', () => {
    expect(agentArguments({ mode: 'start', sessionId: ID })).toEqual(['--session-id', ID]);
  });

  it('resumes a session by its id', () => {
    expect(agentArguments({ mode: 'resume', sessionId: ID, settingsFile: 's.json' })).toEqual([
      '--resume',
      ID,
      '--settings',
      's.json',
    ]);
  });

  it('keeps paths with spaces as single arguments and puts variadic ones last', () => {
    const args = agentArguments({
      mode: 'start',
      sessionId: ID,
      settingsFile: 'C:\\Users\\a b\\.dranops\\session-settings.json',
      model: 'sonnet',
      agent: 'reviewer',
      extraDirs: ['C:\\work\\other project', 'C:\\work\\third'],
      prompt: '-- check the "quoted" part',
    });
    expect(args).toEqual([
      '--session-id',
      ID,
      '--settings',
      'C:\\Users\\a b\\.dranops\\session-settings.json',
      '--model',
      'sonnet',
      '--agent',
      'reviewer',
      '--add-dir',
      'C:\\work\\other project',
      'C:\\work\\third',
      '--',
      '-- check the "quoted" part',
    ]);
  });

  it("gives Dranops' tool server before the extra folders, both taking several values", () => {
    expect(
      agentArguments({
        mode: 'start',
        sessionId: ID,
        mcpConfig: 'C:\\data\\tools\\inst-1.json',
        extraDirs: ['C:\\work\\doc'],
        prompt: 'Go',
      }),
    ).toEqual([
      '--session-id',
      ID,
      '--mcp-config',
      'C:\\data\\tools\\inst-1.json',
      '--add-dir',
      'C:\\work\\doc',
      '--',
      'Go',
    ]);
  });

  it('leaves out an empty list of extra folders', () => {
    expect(agentArguments({ mode: 'start', sessionId: ID, extraDirs: [] })).not.toContain(
      '--add-dir',
    );
  });
});

describe('agentArguments, roles', () => {
  /** Every tool of the agent CLI that changes a file or runs a command. */
  const WRITING = ['Edit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', 'acceptEdits'];

  it.each(['orchestrator', 'master'] as const)(
    "gives the %s the reading tools only, refused without a question beyond them, and Dranops' tools alone",
    (role) => {
      const args = agentArguments({
        mode: 'start',
        sessionId: ID,
        role,
        agent: role,
        mcpConfig: 'm.json',
        prompt: 'Hi',
      });
      expect(args).toEqual([
        '--session-id',
        ID,
        '--agent',
        role,
        '--permission-mode',
        'dontAsk',
        '--mcp-config',
        'm.json',
        '--strict-mcp-config',
        '--tools',
        'Read,Glob,Grep,Agent,ToolSearch',
        '--allowedTools',
        'Read',
        'Glob',
        'Grep',
        'mcp__dranops',
        '--',
        'Hi',
      ]);
      for (const tool of WRITING) expect(args.join(' ')).not.toContain(tool);
    },
  );

  it("gives a support session the reading tools and Dranops' support tools only", () => {
    const args = agentArguments({
      mode: 'start',
      sessionId: ID,
      role: 'support',
      agent: 'support',
      mcpConfig: 'm.json',
    });
    expect(args).toEqual([
      '--session-id',
      ID,
      '--agent',
      'support',
      '--permission-mode',
      'dontAsk',
      '--mcp-config',
      'm.json',
      '--strict-mcp-config',
      '--tools',
      'Read,Glob,Grep,Agent,ToolSearch',
      '--allowedTools',
      'Read',
      'Glob',
      'Grep',
      'mcp__dranops__propose_remote_command',
      'mcp__dranops__propose_local_command',
      'mcp__dranops__card_status',
      'mcp__dranops__read_result',
      'mcp__dranops__add_note',
      'mcp__dranops__list_notes',
    ]);
    for (const tool of WRITING) expect(args.join(' ')).not.toContain(tool);
    expect(args).not.toContain('mcp__dranops');
  });

  it('keeps a reading role read only, whatever permissions it is given', () => {
    const args = agentArguments({
      mode: 'resume',
      sessionId: ID,
      role: 'orchestrator',
      permissions: { access: 'edit', allow: ['Bash(npm test)'] },
    });
    expect(args).toContain('dontAsk');
    expect(args).not.toContain('acceptEdits');
    expect(args).not.toContain('Bash(npm test)');
  });

  it.each(['project-manager', 'specialist'] as const)(
    'leaves the %s with the tools of the session',
    (role) => {
      expect(agentArguments({ mode: 'start', sessionId: ID, role })).toEqual(['--session-id', ID]);
    },
  );
});

describe('agentArguments, cheapest model', () => {
  it('names the cheapest model itself, so callers need not know it', () => {
    expect(agentArguments({ mode: 'start', sessionId: ID, cheapestModel: true })).toEqual([
      '--session-id',
      ID,
      '--model',
      'haiku',
    ]);
  });

  it('lets an explicit model win', () => {
    expect(
      agentArguments({ mode: 'start', sessionId: ID, cheapestModel: true, model: 'sonnet' }),
    ).toContain('sonnet');
  });
});

describe('agentArguments, non-interactive', () => {
  it('prints the answer and exits, with the prompt last', () => {
    expect(
      agentArguments({
        mode: 'start',
        sessionId: ID,
        settingsFile: 's.json',
        model: 'haiku',
        nonInteractive: true,
        prompt: 'Reply with ok',
      }),
    ).toEqual([
      '-p',
      '--session-id',
      ID,
      '--settings',
      's.json',
      '--model',
      'haiku',
      '--',
      'Reply with ok',
    ]);
  });
});

describe('agentArguments, effort', () => {
  it('passes the effort level, before the extra folders', () => {
    expect(
      agentArguments({ mode: 'start', sessionId: ID, effort: 'high', extraDirs: ['/b'] }),
    ).toEqual(['--session-id', ID, '--effort', 'high', '--add-dir', '/b']);
  });

  it('knows the levels the agent CLI accepts', () => {
    expect(EFFORT_LEVELS).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(isEffortLevel('max')).toBe(true);
    expect(isEffortLevel('extreme')).toBe(false);
  });
});

describe('agentArguments, agents given at launch', () => {
  it('passes definitions the session would not find as JSON, before the options taking several values', () => {
    expect(
      agentArguments({
        mode: 'start',
        sessionId: ID,
        agent: 'project-manager',
        agents: {
          'api-developer': {
            description: 'Develops "api".',
            prompt: 'You develop.',
            tools: ['Read'],
            model: 'sonnet',
          },
        },
        mcpConfig: 'm.json',
      }),
    ).toEqual([
      '--session-id',
      ID,
      '--agent',
      'project-manager',
      '--agents',
      '{"api-developer":{"description":"Develops \\"api\\".","prompt":"You develop.","tools":["Read"],"model":"sonnet"}}',
      '--mcp-config',
      'm.json',
    ]);
  });

  it("gives a step's permissions: read-only refuses what is not listed, without asking", () => {
    const args = agentArguments({
      mode: 'resume',
      sessionId: 'abc',
      model: 'opus',
      permissions: { access: 'read', allow: ['Bash(git log *)'] },
      extraDirs: ['/work/doc'],
      prompt: 'Review.',
    });
    expect(args).toEqual([
      '--resume',
      'abc',
      '--model',
      'opus',
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      'Read',
      'Glob',
      'Grep',
      'Bash(git log *)',
      'mcp__dranops',
      '--add-dir',
      '/work/doc',
      '--',
      'Review.',
    ]);
  });

  it("gives a step's permissions: an editing step edits without asking", () => {
    const args = agentArguments({
      mode: 'resume',
      sessionId: 'abc',
      permissions: { access: 'edit' },
    });
    expect(args).toEqual([
      '--resume',
      'abc',
      '--permission-mode',
      'acceptEdits',
      '--allowedTools',
      'mcp__dranops',
    ]);
  });
});

describe('PROBE_ARGUMENTS', () => {
  it('asks the cheapest model for one word, streams the events, and keeps nothing', () => {
    expect(PROBE_ARGUMENTS).toEqual([
      '-p',
      '--model',
      'haiku',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--',
      'Reply with the single word ok.',
    ]);
  });
});

describe('trackerReadArguments', () => {
  it('asks the cheapest model, allows only the given tools, bounds the turns and keeps nothing', () => {
    expect(trackerReadArguments(['mcp__linear__list_issues'], 'List the issues.')).toEqual([
      '-p',
      '--model',
      'haiku',
      '--output-format',
      'json',
      '--max-turns',
      '12',
      '--no-session-persistence',
      '--allowedTools',
      'mcp__linear__list_issues',
      '--',
      'List the issues.',
    ]);
  });
});
