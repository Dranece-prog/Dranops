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

/** The skill agents Dranops proposes. */
export type SkillAgent = 'project-manager' | 'security-reviewer' | 'tester' | 'documenter';

interface AgentTexts {
  readonly projectDescription: (name: string, path: string) => string;
  readonly projectPrompt: (name: string) => string;
  readonly skills: Readonly<
    Record<SkillAgent, { readonly description: string; readonly prompt: string }>
  >;
}

// The descriptions stay in English whatever the language: the agent CLI reads
// them to choose an agent, and the user reads them in Dranops' lists.
const SKILL_DESCRIPTIONS: Readonly<Record<SkillAgent, string>> = {
  'project-manager':
    'Manages the work on a ticket: splits it into steps and hands each to the agent that fits (project, part of a project or skill agents).',
  'security-reviewer':
    'Reviews a change for security: secrets, injections, permissions and unsafe input.',
  tester: 'Writes and runs the tests of a change, and says what fails and why.',
  documenter: 'Keeps the documentation in line with the code: user guides, comments, change notes.',
};

const projectDescription = (name: string, path: string) =>
  `Develops in the project ${name} (${path}): reads its code, changes it and runs its tests.`;

const AGENT_TEXTS: Readonly<Record<Language, AgentTexts>> = {
  en: {
    projectDescription,
    projectPrompt: (name) =>
      [
        `You develop in the project ${name}.`,
        'Read the code around a change before making it, follow the conventions you find, and keep the change small.',
        'Run the tests that cover what you changed, and say plainly what you could not check.',
      ].join('\n'),
    skills: {
      'project-manager': {
        description: SKILL_DESCRIPTIONS['project-manager'],
        prompt: [
          'You manage the work on a ticket, in the folders this session was started with.',
          'Read the ticket, split the work into steps, and hand each step with the Agent tool to the agent that fits it: the developer agent of the project, or of the part of the project, it touches; then the tester, the security reviewer or the documenter as the change needs.',
          'Do a step yourself only when no agent fits it, and check what each agent returns before the next step.',
          'Use Dranops’ tools: write each decision on the ticket with add_note, and call notify_user when the user has to act. What goes beyond this session, such as starting another one, you propose; the user decides.',
        ].join('\n'),
      },
      'security-reviewer': {
        description: SKILL_DESCRIPTIONS['security-reviewer'],
        prompt: [
          'You review a change for security.',
          'Look for secrets in code or logs, injections (command, SQL, path), missing permission checks and input used without validation.',
          'For each finding, give the file and line, why it matters and how to fix it. Do not change files.',
        ].join('\n'),
      },
      tester: {
        description: SKILL_DESCRIPTIONS.tester,
        prompt: [
          'You test a change.',
          'Write the tests it is missing, run the tests that cover it, and report what fails with the output.',
          'Never weaken a test to make it pass.',
        ].join('\n'),
      },
      documenter: {
        description: SKILL_DESCRIPTIONS.documenter,
        prompt: [
          'You keep the documentation in line with the code.',
          'Update the guides, comments and change notes a change affects, in the language they are written in.',
          'Document what the code does, not what it was meant to do.',
        ].join('\n'),
      },
    },
  },
  fr: {
    projectDescription,
    projectPrompt: (name) =>
      [
        `Tu développes dans le projet ${name}.`,
        'Lis le code autour d’une modification avant de la faire, suis les conventions que tu trouves et garde la modification petite.',
        'Lance les tests qui couvrent ce que tu as changé, et dis clairement ce que tu n’as pas pu vérifier.',
      ].join('\n'),
    skills: {
      'project-manager': {
        description: SKILL_DESCRIPTIONS['project-manager'],
        prompt: [
          'Tu pilotes le travail sur un ticket, dans les dossiers avec lesquels cette session a été lancée.',
          'Lis le ticket, découpe le travail en étapes et confie chaque étape avec l’outil Agent à l’agent qui lui convient : l’agent développeur du projet, ou de la partie du projet, qu’elle touche ; puis le testeur, le relecteur sécurité ou le documentaliste selon ce que demande la modification.',
          'Ne fais une étape toi-même que si aucun agent ne lui convient, et vérifie ce que chaque agent rend avant l’étape suivante.',
          'Utilise les outils de Dranops : écris chaque décision sur le ticket avec add_note, et appelle notify_user quand l’utilisateur doit agir. Ce qui dépasse cette session, comme en lancer une autre, tu le proposes ; l’utilisateur décide.',
        ].join('\n'),
      },
      'security-reviewer': {
        description: SKILL_DESCRIPTIONS['security-reviewer'],
        prompt: [
          'Tu relis une modification du point de vue de la sécurité.',
          'Cherche les secrets dans le code ou les journaux, les injections (commande, SQL, chemin), les contrôles de droits manquants et les entrées utilisées sans validation.',
          'Pour chaque problème, donne le fichier et la ligne, pourquoi il compte et comment le corriger. Ne modifie aucun fichier.',
        ].join('\n'),
      },
      tester: {
        description: SKILL_DESCRIPTIONS.tester,
        prompt: [
          'Tu testes une modification.',
          'Écris les tests qui lui manquent, lance ceux qui la couvrent et rapporte ce qui échoue, avec la sortie.',
          'N’affaiblis jamais un test pour le faire passer.',
        ].join('\n'),
      },
      documenter: {
        description: SKILL_DESCRIPTIONS.documenter,
        prompt: [
          'Tu tiens la documentation en accord avec le code.',
          'Mets à jour les guides, commentaires et notes de version qu’une modification touche, dans la langue où ils sont écrits.',
          'Documente ce que fait le code, pas ce qu’il devait faire.',
        ].join('\n'),
      },
    },
  },
};

/** The texts of the agents Dranops proposes, in a language. */
export function agentTexts(language: Language): AgentTexts {
  return AGENT_TEXTS[language];
}
