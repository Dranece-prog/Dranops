// Prompts Dranops writes on its own, in each supported language. This file is the
// one place of the repository holding text that is not English.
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
  readonly instruction: string;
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
    instruction:
      'Analyse the ticket, then carry it out. Ask me whenever something is unclear or a choice is mine to make.',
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
    instruction:
      "Analyse le ticket, puis réalise-le. Demande-moi dès que quelque chose n'est pas clair ou qu'un choix me revient.",
  },
};

/**
 * First message of a session started for a ticket. The ticket's content is given
 * to the agent directly, as the user wrote it. Without a request of their own,
 * the user asks for the ticket to be handled; with one (a review, a test), the
 * ticket is its context.
 */
export function ticketPrompt(
  ticket: Ticket,
  options: {
    readonly language?: Language;
    readonly request?: string;
    readonly otherFolders?: readonly string[];
  } = {},
): string {
  const { language = 'en', request, otherFolders = [] } = options;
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
  return [
    request === undefined ? texts.handle(heading) : texts.about(heading),
    `${description}\n${texts.source}`,
    ...(otherFolders.length > 0 ? [`${texts.otherFolders}\n${folders}`] : []),
    request ?? texts.instruction,
  ].join('\n\n');
}
