import { describe, expect, it } from 'vitest';

import { isJobScope, JOB_SCOPES, readsOnly, type JobScope } from '../domain/scope.js';
import { LANGUAGES, parseLanguage } from '../domain/settings.js';
import type { Ticket } from '../domain/ticket.js';
import { STEP_KINDS } from '../domain/workflow.js';
import {
  masterNoteLine,
  MAX_TICKET_BODY,
  resultLine,
  reviewStep,
  stepPrompt,
  supportPrompt,
  ticketPrompt,
} from './prompts.js';
import { HOST } from '../domain/environment.js';
import type { SupportRequest } from '../domain/support.js';

const rate: Ticket = {
  ref: { source: 'local', id: 'APP-1' },
  title: 'Rate limit',
  body: 'Limit to 10/s.\n',
  state: 'open',
  projectIds: ['a'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('ticketPrompt', () => {
  it('asks for the ticket to be handled, in English by default', () => {
    expect(ticketPrompt(rate)).toBe(
      'Work on ticket APP-1: Rate limit\n\nLimit to 10/s.\n' +
        '(The ticket lives in Dranops, not in the project: the above is all of it.)\n\n' +
        'Analyse the ticket, then carry it out. Ask me whenever something is unclear or a choice is mine to make.',
    );
  });

  it('writes the whole message in French when asked, ticket content untouched', () => {
    expect(ticketPrompt(rate, { language: 'fr' })).toBe(
      'Traite le ticket APP-1 : Rate limit\n\nLimit to 10/s.\n' +
        '(Le ticket vit dans Dranops, pas dans le projet : ce qui précède est son contenu complet.)\n\n' +
        "Analyse le ticket, puis réalise-le. Demande-moi dès que quelque chose n'est pas clair ou qu'un choix me revient.",
    );
  });

  it("gives the ticket as context of the user's own request", () => {
    const prompt = ticketPrompt(rate, { request: 'Only review it.', otherFolders: ['/work/b'] });
    expect(prompt).toBe(
      'This session is about ticket APP-1: Rate limit\n\nLimit to 10/s.\n' +
        '(The ticket lives in Dranops, not in the project: the above is all of it.)\n\n' +
        'The ticket also concerns these folders:\n- /work/b\n\nOnly review it.',
    );
  });

  it.each(LANGUAGES)('says when there is no description and cuts a huge one (%s)', (language) => {
    const empty = ticketPrompt({ ...rate, body: '  ' }, { language });
    expect(empty).toMatch(/\n\n\((no description|pas de description)\)\n\(/);
    const huge = ticketPrompt({ ...rate, body: 'x'.repeat(MAX_TICKET_BODY + 5) }, { language });
    expect(huge).toContain('Dranops');
    expect(huge.length).toBeLessThan(MAX_TICKET_BODY + 500);
  });
});

describe('ticketPrompt for a job scope', () => {
  const ask = (scope: JobScope, language: 'en' | 'fr' = 'en') =>
    ticketPrompt(rate, { scope, language }).split('\n\n').at(-1);

  it('keeps the full chain as the default', () => {
    expect(ticketPrompt(rate, { scope: 'full' })).toBe(ticketPrompt(rate));
  });

  it('asks each scope for its own job, and a job that only reads not to change files', () => {
    expect(ask('analyse')).toBe(
      'Analyse the ticket and the code it concerns, then tell me what you would do and why. Do not change any file.',
    );
    expect(ask('implement')).toBe(
      'Carry out the ticket. Ask me whenever something is unclear or a choice is mine to make.',
    );
    expect(ask('test')).toBe(
      'Test what was done for the ticket on this branch: run the tests, try it, and tell me what works and what does not. Do not change the code under test.',
    );
    expect(ask('review')).toBe(
      'Review the changes made for the ticket on this branch, compared with its base branch, and list the problems, most serious first. Do not change any file.',
    );
  });

  it('has every scope in French too', () => {
    for (const scope of JOB_SCOPES) {
      const fr = ask(scope, 'fr');
      expect(fr).toBeDefined();
      expect(fr).not.toBe(ask(scope));
    }
  });

  it("follows a scope with the user's own request", () => {
    const prompt = ticketPrompt(rate, { scope: 'review', request: 'Mind the cache.' });
    expect(prompt.split('\n\n').slice(-2)).toEqual([
      'Review the changes made for the ticket on this branch, compared with its base branch, and list the problems, most serious first. Do not change any file.',
      'Mind the cache.',
    ]);
  });
});

describe('ticketPrompt for a GitHub issue', () => {
  it('says where the issue lives, and that the text is as last read', () => {
    const issue: Ticket = {
      ...rate,
      ref: { source: 'github', id: 'GH-4' },
      url: 'https://github.com/example-owner/web/issues/4',
    };
    expect(ticketPrompt(issue).split('\n\n')[1]).toBe(
      'Limit to 10/s.\n(The ticket is the GitHub issue https://github.com/example-owner/web/issues/4: the above is its text when Dranops last read it.)',
    );
    expect(ticketPrompt(issue, { language: 'fr' }).split('\n\n')[1]).toBe(
      "Limit to 10/s.\n(Le ticket est l'issue GitHub https://github.com/example-owner/web/issues/4 : ce qui précède est son texte lors de la dernière lecture par Dranops.)",
    );
  });
});

describe('job scopes', () => {
  it('knows the scopes, and which only read', () => {
    expect(JOB_SCOPES).toEqual(['full', 'analyse', 'implement', 'test', 'review']);
    expect(JOB_SCOPES.filter(readsOnly)).toEqual(['analyse', 'test', 'review']);
    expect(isJobScope('review')).toBe(true);
    expect(isJobScope('deploy')).toBe(false);
  });
});

describe('parseLanguage', () => {
  it('reads the supported languages whatever the case', () => {
    expect(parseLanguage('FR')).toBe('fr');
    expect(parseLanguage('de')).toBeUndefined();
  });
});

describe('stepPrompt', () => {
  const plan = { id: 'plan', kind: 'plan' as const };

  it('has every step kind in each language, each ending on how to report', () => {
    for (const language of LANGUAGES) {
      for (const kind of STEP_KINDS) {
        if (kind === 'custom' || kind === 'manual-test') continue;
        const prompt = stepPrompt({ id: kind, kind }, { language });
        expect(prompt.length).toBeGreaterThan(40);
        expect(prompt).toContain('mcp__dranops__step_report');
      }
    }
    expect(stepPrompt(plan, { language: 'fr' })).not.toBe(stepPrompt(plan, { language: 'en' }));
  });

  it('tells every step an agent runs how to make a step wait for the user, for a real risk', () => {
    for (const kind of STEP_KINDS) {
      if (kind === 'manual-test') continue;
      const en = stepPrompt({ id: 'a-step', kind, prompt: 'Do it.' });
      expect(en).toContain('mcp__dranops__step_require_human');
      expect(en).toContain('not by habit');
      // The report stays the last word.
      expect(en.split('\n\n').at(-1)).toContain('mcp__dranops__step_report');
      const fr = stepPrompt({ id: 'a-step', kind, prompt: 'Fais-le.' }, { language: 'fr' });
      expect(fr).toContain('mcp__dranops__step_require_human');
      expect(fr).toContain('pas par habitude');
    }
  });

  it('has a job that tests run the tests only, and a job that reads report what it finds', () => {
    const tests = { id: 'unit-tests', kind: 'unit-tests' as const };
    expect(stepPrompt(tests).split('\n\n')[0]).toContain('write or complete the unit tests');
    const run = stepPrompt(tests, { scope: 'test' }).split('\n\n')[0];
    expect(run).toBe(
      'Step unit-tests: run the tests that cover what was done for the ticket, and report "done" with what passes and what fails. Do not change any file.',
    );
    expect(stepPrompt(tests, { scope: 'test', language: 'fr' })).toContain(
      'lance les tests qui couvrent ce qui a été fait pour le ticket',
    );
    const review = { id: 'review', kind: 'review' as const };
    expect(stepPrompt(review)).toContain('outcome "rework"');
    expect(stepPrompt(review, { scope: 'implement' })).toContain('outcome "rework"');
    for (const scope of ['review', 'test', 'analyse'] as const) {
      expect(stepPrompt(review, { scope })).not.toContain('outcome "rework"');
    }
  });

  it('names the step, and says not to go on to the next one', () => {
    expect(stepPrompt(plan).split('\n\n')[0]).toBe(
      "Step plan: write the plan of the change, in the order you would make it, with the files it touches and how it will be checked by the project's tests (the tests to add or change, not commands to try by hand). Do not change any file yet.",
    );
    expect(stepPrompt(plan)).toContain('Do not go on to the next step: Dranops starts it.');
  });

  it('asks the analysis for its recommendation, with the steps and the models', () => {
    const analysis = stepPrompt(
      { id: 'analysis', kind: 'analysis' },
      {
        workflow: {
          steps: [
            { id: 'analysis', mode: 'auto', model: 'opus' },
            { id: 'implementation', mode: 'auto', model: 'sonnet' },
            { id: 'delivery', mode: 'human' },
          ],
          models: ['haiku', 'sonnet', 'opus'],
        },
      },
    );
    expect(analysis).toContain('mcp__dranops__workflow_recommend');
    expect(analysis).toContain(
      'The steps: analysis (auto, opus), implementation (auto, sonnet), delivery (human). The models, cheapest first: haiku, sonnet, opus.',
    );
    expect(analysis.indexOf('workflow_recommend')).toBeLessThan(analysis.indexOf('step_report'));
    const french = stepPrompt(
      { id: 'analysis', kind: 'analysis' },
      { language: 'fr', workflow: { steps: [{ id: 'plan', mode: 'human' }], models: ['opus'] } },
    );
    expect(french).toContain(
      'Les étapes : plan (human). Les modèles, du moins cher au plus capable : opus.',
    );
    // Another step is not asked.
    expect(stepPrompt(plan, { workflow: { steps: [], models: [] } })).not.toContain(
      'workflow_recommend',
    );
  });

  it('gives a suggested review its title and prompt, in each language', () => {
    expect(reviewStep('performance')).toEqual({
      id: 'performance-review',
      kind: 'custom',
      title: 'Performance review',
      prompt:
        'review the changes made on this branch for performance: slow paths, repeated work, blocking calls and queries in loops. Do not change any file.',
    });
    expect(reviewStep('dead-code', 'fr')).toMatchObject({
      id: 'dead-code-review',
      title: 'Revue du code mort',
    });
    expect(reviewStep('security')).toEqual({ id: 'security-review', kind: 'security-review' });
  });

  it('tells the agent to report a step blocked by something a better model would not fix', () => {
    expect(stepPrompt(plan)).toContain('outcome "blocked"');
    expect(stepPrompt(plan, { language: 'fr' })).toContain('outcome "blocked"');
  });

  it("has the work checked through the project's tests, not with commands tried by hand", () => {
    const plan = stepPrompt({ id: 'plan', kind: 'plan' });
    expect(plan).toContain("checked by the project's tests");
    const implementation = stepPrompt({ id: 'implementation', kind: 'implementation' });
    expect(implementation).toContain("Check it by running the project's tests");
    expect(implementation).toContain('add one rather than trying the code by hand');
    const fr = stepPrompt({ id: 'implementation', kind: 'implementation' }, { language: 'fr' });
    expect(fr).toContain('en lançant les tests du projet');
    expect(fr).toContain('plutôt que d’essayer le code à la main');
    expect(stepPrompt({ id: 'plan', kind: 'plan' }, { language: 'fr' })).toContain(
      'vérifié par les tests du projet',
    );
  });

  it('lets a review send the work back', () => {
    expect(stepPrompt({ id: 'review', kind: 'review' })).toContain('outcome "rework"');
    expect(stepPrompt(plan)).not.toContain('outcome "rework"');
  });

  it('gives a custom step its own prompt, and a step run again what to work from', () => {
    const custom = { id: 'docs', kind: 'custom' as const, prompt: 'Update the user guide.' };
    expect(stepPrompt(custom).split('\n\n')[0]).toBe('Step docs: Update the user guide.');
    expect(stepPrompt(plan, { feedback: 'Split the migration.' })).toContain(
      'This step runs again. Work from this:\nSplit the migration.',
    );
  });

  it("gives a step the master's notes not yet delivered, after what to work from", () => {
    const prompt = stepPrompt(
      { id: 'implementation', kind: 'implementation' },
      { feedback: 'Fix the test.', notes: ['SHOP-2 renamed the cart total.', 'Keep it small.'] },
    );
    const parts = prompt.split('\n\n');
    expect(parts[1]).toBe('This step runs again. Work from this:\nFix the test.');
    expect(parts[2]).toBe(
      'The master of this feature sent these notes:\n- SHOP-2 renamed the cart total.\n- Keep it small.',
    );
    expect(
      stepPrompt({ id: 'plan', kind: 'plan' }, { language: 'fr', notes: ['Attends SHOP-2.'] }),
    ).toContain('Le master de cette fonctionnalité a envoyé ces notes :\n- Attends SHOP-2.');
    expect(stepPrompt({ id: 'plan', kind: 'plan' }, { notes: [] })).not.toContain('master');
  });

  it("puts the ticket first on the job's first step", () => {
    expect(stepPrompt(plan, { ticket: 'Work on ticket APP-1' }).split('\n\n')[0]).toBe(
      'Work on ticket APP-1',
    );
  });
});

describe('resultLine', () => {
  it('tells the session on one line what the user sent, and how to read it', () => {
    expect(resultLine({ id: 'card-3', exitCode: 1 })).toBe(
      'Dranops: the user sent the result of card-3 (exit code 1). Read it with read_result card-3.',
    );
    expect(resultLine({ id: 'sent-2', server: 'app-1' })).toBe(
      'Dranops: the user sent text from the terminal of app-1. Read it with read_result sent-2.',
    );
    expect(resultLine({ id: 'sent-4' })).toBe(
      'Dranops: the user sent text from a local terminal. Read it with read_result sent-4.',
    );
    expect(resultLine({ id: 'sent-4' }, 'fr')).toBe(
      'Dranops : l’utilisateur a envoyé du texte d’un terminal local. Lis-le avec read_result sent-4.',
    );
    expect(resultLine({ id: 'card-3', exitCode: 0 }, 'fr')).toBe(
      'Dranops : l’utilisateur a envoyé le résultat de card-3 (code de retour 0). Lis-le avec read_result card-3.',
    );
    expect(resultLine({ id: 'sent-2', server: 'app-1' }, 'fr')).toBe(
      'Dranops : l’utilisateur a envoyé du texte du terminal de app-1. Lis-le avec read_result sent-2.',
    );
  });
});

describe('masterNoteLine', () => {
  it('types the notes on one line, for a session waiting at its prompt', () => {
    expect(masterNoteLine(['Rename it.', 'Then\nrun the tests.'])).toBe(
      'The master of this feature sent these notes: Rename it. | Then run the tests.',
    );
    expect(masterNoteLine(['Renomme-le.'], 'fr')).toBe(
      'Le master de cette fonctionnalité a envoyé ces notes : Renomme-le.',
    );
  });
});

describe('supportPrompt', () => {
  const request: SupportRequest = {
    channel: 'email',
    summary: 'Orders stay pending since this morning.',
    ticket: 'HD-42',
    target: 'production',
    servers: ['app-1', 'db-1'],
    sshSide: HOST,
  };

  it('gives the request and the SSH terminals at hand', () => {
    expect(supportPrompt(request)).toBe(
      'Support request received by email (ticket HD-42), about the production environment: Orders stay pending since this morning.\n\nSSH terminals open: app-1, db-1. Start by telling the user what you understand of the problem and what to check first, then propose the first command.',
    );
  });

  it('says when only local commands are possible, in French too', () => {
    const local: SupportRequest = {
      channel: 'phone',
      summary: request.summary,
      target: 'production',
      servers: [],
      sshSide: HOST,
    };
    expect(supportPrompt(local, 'fr')).toBe(
      'Demande de support reçue par téléphone, sur l’environnement production : Orders stay pending since this morning.\n\nAucun terminal SSH n’est ouvert : seules les commandes locales sont possibles. Commence par dire à l’utilisateur ce que tu comprends du problème et ce qu’il faut vérifier d’abord, puis propose la première commande.',
    );
  });
});
