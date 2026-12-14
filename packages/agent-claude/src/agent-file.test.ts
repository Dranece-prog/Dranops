import { describe, expect, it } from 'vitest';

import { agentFileName, checkAgentName, parseAgentFile, writeAgentFile } from './agent-file.js';

const value = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('parseAgentFile', () => {
  it('reads the fields Dranops knows, and the prompt after the front matter', () => {
    const file = [
      '---',
      'name: api-developer',
      'description: Works on the API of project-a.',
      'tools: Read, Grep, Bash',
      'model: sonnet',
      'dranopsFolder: src/api',
      '---',
      '',
      'You work on the API.',
      'Keep the tests green.',
      '',
    ].join('\n');
    expect(value(parseAgentFile(file)).definition).toEqual({
      name: 'api-developer',
      description: 'Works on the API of project-a.',
      tools: ['Read', 'Grep', 'Bash'],
      model: 'sonnet',
      folder: 'src/api',
      prompt: 'You work on the API.\nKeep the tests green.',
    });
  });

  it('reads quoted values, YAML lists, folded text, and Windows line endings', () => {
    const file = [
      '---',
      'name: "tester"',
      'description: >',
      '  Runs the tests',
      '  and reports.',
      'tools:',
      '  - Read',
      '  - Bash',
      '---',
      'Run them.',
    ].join('\r\n');
    expect(value(parseAgentFile(file)).definition).toEqual({
      name: 'tester',
      description: 'Runs the tests and reports.',
      tools: ['Read', 'Bash'],
      prompt: 'Run them.',
    });
    expect(
      value(parseAgentFile("---\nname: x\ndescription: 'It''s fine'\ntools: [Read, Edit]\n---\n"))
        .definition,
    ).toMatchObject({ description: "It's fine", tools: ['Read', 'Edit'] });
  });

  it('refuses what the agent CLI skips, saying why', () => {
    expect(parseAgentFile('Just a prompt.')).toEqual({
      ok: false,
      error: 'no front matter (a block between two --- lines at the top)',
    });
    expect(parseAgentFile('---\nname: x\n---\nPrompt')).toEqual({
      ok: false,
      error: 'no description',
    });
    expect(parseAgentFile('---\ndescription: d\n---\n')).toEqual({ ok: false, error: 'no name' });
    expect(parseAgentFile('---\nname: a:b\ndescription: d\n---\n')).toEqual({
      ok: false,
      error: 'the name "a:b" contains ":"',
    });
  });
});

describe('writeAgentFile', () => {
  it('writes a file the parser reads back the same', () => {
    const definition = {
      name: 'security-reviewer',
      description: 'Reviews changes for security: "secrets", injection.',
      tools: ['Read', 'Grep'],
      model: 'opus',
      folder: 'src/auth',
      prompt: 'Review the change.\n\nSay what you found.',
    };
    const text = writeAgentFile(definition);
    expect(text.startsWith('---\nname: security-reviewer\n')).toBe(true);
    expect(text.endsWith('Say what you found.\n')).toBe(true);
    expect(value(parseAgentFile(text)).definition).toEqual(definition);
  });

  it('keeps the fields Dranops does not know, as they were written', () => {
    const before = [
      '---',
      'name: tester',
      'description: Runs the tests.',
      'color: green',
      'hooks:',
      '  Stop:',
      '    - command: echo done',
      'model: haiku',
      '---',
      'Old prompt.',
      '',
    ].join('\n');
    const parsed = value(parseAgentFile(before));
    const after = writeAgentFile(
      { ...parsed.definition, model: 'sonnet', prompt: 'New prompt.' },
      parsed.kept,
    );
    expect(after).toBe(
      [
        '---',
        'name: tester',
        'description: Runs the tests.',
        'model: sonnet',
        'color: green',
        'hooks:',
        '  Stop:',
        '    - command: echo done',
        '---',
        '',
        'New prompt.',
        '',
      ].join('\n'),
    );
  });
});

describe('agent names', () => {
  it('accepts lower-case words joined by hyphens for a new agent', () => {
    expect(checkAgentName('api-developer')).toBeUndefined();
    expect(checkAgentName('Api')).toBe(
      'An agent name is lower-case letters, digits and hyphens, starting with a letter: "Api" is not.',
    );
    expect(checkAgentName('a/b')).toBeDefined();
    expect(checkAgentName('x'.repeat(65))).toBe('An agent name has 64 characters at most.');
  });

  it('names the file after the agent', () => {
    expect(agentFileName('api-developer')).toBe('api-developer.md');
  });
});
