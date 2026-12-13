// Prompts Dranops writes on its own, in each supported language. This file is the
// one place of the repository holding text that is not English.
import type { JobScope } from '../domain/scope.js';
import type { Language } from '../domain/settings.js';
import type { Ticket } from '../domain/ticket.js';

/** Beyond this a description is cut: a command line on Windows holds 32,767 characters. */
export const MAX_TICKET_BODY = 20_000;

interface TicketTexts {
  readonly handle: (ticket: string) => string;
  readonly about: (ticket: string) => string;
  readonly heading: (id: string, title: string) => string;
  readonly noDescription: string;
  readonly cut: string;
  readonly otherFolders: string;
  /** The agent must not look for the ticket in the project. */
  readonly source: string;
  readonly githubSource: (url: string) => string;
  /** What each job scope asks for; `full` is the whole chain. */
  readonly scopes: Readonly<Record<JobScope, string>>;
}

const TICKET_TEXTS: Readonly<Record<Language, TicketTexts>> = {
  en: {
    handle: (ticket) => `Work on ticket ${ticket}`,
    about: (ticket) => `This session is about ticket ${ticket}`,
    heading: (id, title) => `${id}: ${title}`,
    noDescription: '(no description)',
    cut: '[description cut by Dranops: too long]',
    otherFolders: 'The ticket also concerns these folders:',
    source: '(The ticket lives in Dranops, not in the project: the above is all of it.)',
    githubSource: (url) =>
      `(The ticket is the GitHub issue ${url}: the above is its text when Dranops last read it.)`,
    scopes: {
      full: 'Analyse the ticket, then carry it out. Ask me whenever something is unclear or a choice is mine to make.',
      analyse:
        'Analyse the ticket and the code it concerns, then tell me what you would do and why. Do not change any file.',
      implement:
        'Carry out the ticket. Ask me whenever something is unclear or a choice is mine to make.',
      test: 'Test what was done for the ticket on this branch: run the tests, try it, and tell me what works and what does not. Do not change the code under test.',
      review:
        'Review the changes made for the ticket on this branch, compared with its base branch, and list the problems, most serious first. Do not change any file.',
    },
  },
  fr: {
    handle: (ticket) => `Traite le ticket ${ticket}`,
    about: (ticket) => `Cette session concerne le ticket ${ticket}`,
    heading: (id, title) => `${id} : ${title}`,
    noDescription: '(pas de description)',
    cut: '[description coupée par Dranops : trop longue]',
    otherFolders: 'Le ticket concerne aussi ces dossiers :',
    source:
      '(Le ticket vit dans Dranops, pas dans le projet : ce qui précède est son contenu complet.)',
    githubSource: (url) =>
      `(Le ticket est l'issue GitHub ${url} : ce qui précède est son texte lors de la dernière lecture par Dranops.)`,
    scopes: {
      full: "Analyse le ticket, puis réalise-le. Demande-moi dès que quelque chose n'est pas clair ou qu'un choix me revient.",
      analyse:
        'Analyse le ticket et le code qu’il concerne, puis dis-moi ce que tu ferais et pourquoi. Ne modifie aucun fichier.',
      implement:
        "Réalise le ticket. Demande-moi dès que quelque chose n'est pas clair ou qu'un choix me revient.",
      test: 'Teste ce qui a été fait pour le ticket sur cette branche : lance les tests, essaie-le, et dis-moi ce qui marche et ce qui ne marche pas. Ne modifie pas le code testé.',
      review:
        'Relis les changements faits pour le ticket sur cette branche, par rapport à sa branche de base, et liste les problèmes, les plus graves d’abord. Ne modifie aucun fichier.',
    },
  },
};

/**
 * First message of a session started for a ticket. The ticket's content is given
 * to the agent directly, as the user wrote it. Without a request of their own,
 * the user asks for the ticket to be handled; with one (a review, a test), the
 * ticket is its context. A scope other than the full chain says what the job is,
 * and the user's request follows it.
 */
export function ticketPrompt(
  ticket: Ticket,
  options: {
    readonly language?: Language;
    readonly request?: string;
    readonly otherFolders?: readonly string[];
    readonly scope?: JobScope;
  } = {},
): string {
  const { language = 'en', request, otherFolders = [], scope = 'full' } = options;
  const texts = TICKET_TEXTS[language];
  const body = ticket.body.trim();
  const description =
    body === ''
      ? texts.noDescription
      : body.length <= MAX_TICKET_BODY
        ? body
        : `${body.slice(0, MAX_TICKET_BODY)}\n${texts.cut}`;
  const heading = texts.heading(ticket.ref.id, ticket.title);
  const folders = otherFolders.map((f) => `- ${f}`).join('\n');
  const source =
    ticket.ref.source === 'github' && ticket.url !== undefined
      ? texts.githubSource(ticket.url)
      : texts.source;
  const asked =
    scope === 'full'
      ? [request ?? texts.scopes.full]
      : [texts.scopes[scope], ...(request !== undefined ? [request] : [])];
  return [
    request === undefined || scope !== 'full' ? texts.handle(heading) : texts.about(heading),
    `${description}\n${source}`,
    ...(otherFolders.length > 0 ? [`${texts.otherFolders}\n${folders}`] : []),
    ...asked,
  ].join('\n\n');
}
