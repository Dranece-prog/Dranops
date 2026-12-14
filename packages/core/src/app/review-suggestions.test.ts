import { describe, expect, it } from 'vitest';

import type { Workflow, WorkflowStep } from '../domain/workflow.js';

import { noteSuggestions, suggestReviews } from './review-suggestions.js';

const none = { paths: ['src/button.css'], added: ['color: red;'] };

describe('suggestReviews', () => {
  it('suggests nothing for an ordinary change', () => {
    expect(suggestReviews(none)).toEqual([]);
  });

  it.each([
    ['src/auth/login.ts', 'src/auth/login.ts touches authentication'],
    ['api/session_store.py', 'api/session_store.py touches sessions or tokens'],
    ['lib/crypto/hash.go', 'lib/crypto/hash.go touches cryptography'],
    ['config/permissions.yml', 'config/permissions.yml touches permissions'],
  ])('a security review for a path such as %s', (path, reason) => {
    expect(suggestReviews({ paths: [path], added: [] })).toEqual([{ review: 'security', reason }]);
  });

  it.each([
    ['const out = eval(input);', 'an added line runs code from a string (eval)'],
    ['exec(`rm ${name}`)', 'an added line runs a command (exec)'],
    ['el.innerHTML = text;', 'an added line writes raw HTML (innerHTML)'],
    [
      'const q = "SELECT * FROM users WHERE id = " + id;',
      'an added line builds SQL by concatenation',
    ],
    ['const apiKey = "sk-123";', 'an added line holds what looks like a secret'],
  ])('a security review for an added line such as %s', (line, reason) => {
    expect(suggestReviews({ paths: ['src/a.ts'], added: [line] })).toEqual([
      { review: 'security', reason },
    ]);
  });

  it.each([
    [
      'db/migrations/0042_add_index.sql',
      [],
      'db/migrations/0042_add_index.sql is a database migration',
    ],
    ['src/a.ts', ['const data = readFileSync(file);'], 'an added line reads a file synchronously'],
    ['src/a.ts', ['while (true) {'], 'an added line loops without end (while (true))'],
    ['src/a.ts', ['setInterval(poll, 10);'], 'an added line runs on a timer (setInterval)'],
  ])('a performance review for %s', (path, added, reason) => {
    expect(suggestReviews({ paths: [path], added })).toEqual([{ review: 'performance', reason }]);
  });

  it.each([
    ['console.log(user);', 'an added line logs to the console'],
    ['debugger;', 'an added line stops in the debugger'],
    ['// const old = compute();', 'an added line is code commented out'],
    ['// TODO remove this', 'an added line says to remove something later'],
  ])('a dead-code review for an added line such as %s', (line, reason) => {
    expect(suggestReviews({ paths: ['src/a.ts'], added: [line] })).toEqual([
      { review: 'dead-code', reason },
    ]);
  });

  it('gives each review once, with its first reason, security first', () => {
    expect(
      suggestReviews({
        paths: ['src/auth/login.ts', 'src/auth/token.ts'],
        added: ['console.log(token);', 'debugger;', 'eval(x)'],
      }),
    ).toEqual([
      { review: 'security', reason: 'src/auth/login.ts touches authentication' },
      { review: 'dead-code', reason: 'an added line logs to the console' },
    ]);
  });

  it('does not read a word inside another as a match', () => {
    expect(
      suggestReviews({ paths: ['docs/author.md', 'src/evaluate.ts'], added: ['evaluate(x);'] }),
    ).toEqual([]);
  });
});

describe('noteSuggestions', () => {
  const step = (id: string, kind: WorkflowStep['kind']): WorkflowStep => ({
    id,
    kind,
    mode: 'auto',
    permissions: { access: 'read' },
    state: 'pending',
    modeBy: 'template',
    modelBy: 'template',
    runs: 0,
  });
  const workflow = (steps: WorkflowStep[]): Workflow => ({ instanceId: 'i', steps, events: [] });
  const security = { review: 'security', reason: 'src/auth.js touches authentication' } as const;
  const deadCode = { review: 'dead-code', reason: 'an added line logs to the console' } as const;

  it('records the new suggestions, once', () => {
    const first = noteSuggestions(workflow([step('delivery', 'delivery')]), [security]);
    expect(first.added).toEqual([security]);
    expect(noteSuggestions(first.workflow, [security]).added).toEqual([]);
  });

  it('suggests nothing the workflow already reviews', () => {
    const reviewed = workflow([
      step('security-review', 'security-review'),
      step('dead-code-review', 'custom'),
      step('delivery', 'delivery'),
    ]);
    expect(noteSuggestions(reviewed, [security, deadCode]).added).toEqual([]);
  });
});
