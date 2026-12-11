import { describe, expect, it } from 'vitest';

import { LANGUAGES, parseLanguage } from '../domain/settings.js';
import type { Ticket } from '../domain/ticket.js';
import { MAX_TICKET_BODY, ticketPrompt } from './prompts.js';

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

describe('parseLanguage', () => {
  it('reads the supported languages whatever the case', () => {
    expect(parseLanguage('FR')).toBe('fr');
    expect(parseLanguage('de')).toBeUndefined();
  });
});
