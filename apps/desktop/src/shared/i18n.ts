// Every string the desktop app shows. Both languages are typed against the
// English keys: a key missing from French, or present in French only, does not
// compile. The key check test finds unused keys and mismatched placeholders.

import type { Language } from '@dranops/core';

export const en = {
  'app.title': 'Dranops',
  'app.demo': 'Demo mode: fabricated data, no agent is started.',
  'app.loading': 'Reading the sessions…',
  'projects.heading': 'Projects',
  'projects.all': 'All projects',
  'projects.empty': 'No projects yet. Add one with: dranops project add <folder>',
  'tickets.heading': 'Tickets',
  'tickets.empty': 'No tickets here.',
  'ticket.open': 'open',
  'ticket.closed': 'closed',
  'ticket.start': 'Start in a terminal',
  'instances.heading': 'Instances',
  'instances.empty': 'No agent sessions.',
  'group.needs-you': 'Needs you',
  'group.working': 'Working',
  'group.quiet': 'Quiet',
  'group.aside': 'Put aside or ended',
  'status.needs-you:permission': 'permission',
  'status.needs-you:question': 'question',
  'status.needs-you:interrupted': 'interrupted',
  'status.blocked': 'blocked',
  'status.unread': 'unread',
  'status.working': 'working',
  'status.idle': 'idle',
  'status.ended': 'ended',
  'status.sleeping': 'sleeping',
  'status.archived': 'archived',
  'status.untitled': 'Untitled session',
  'detail.none': 'Select an instance to see its detail.',
  'detail.status': 'Status',
  'detail.reason': 'Reason',
  'detail.since': 'Since',
  'detail.project': 'Project',
  'detail.ticket': 'Ticket',
  'detail.branch': 'Branch',
  'detail.folder': 'Folder',
  'detail.environment': 'Runs on',
  'detail.session': 'Session',
  'detail.cost': 'Cost',
  'detail.context': 'Context',
  'detail.last-answer': 'Last answer',
  'detail.no-answer': 'No answer yet.',
  'detail.open-terminal': 'Open in terminal',
  'detail.opened': 'Opened in a terminal.',
  'ticket.started': 'Started in a terminal.',
  'detail.none-value': '—',
  'reason.permission': 'asks permission to use {tool}',
  'reason.permission-any': 'asks for a permission',
  'reason.question': 'asks a question',
  'reason.interrupted': 'stopped in the middle of a turn',
  'reason.unread': 'answered, not read yet',
  'reason.blocked': 'failed: {detail}',
  'reason.background': '{detail} still running',
  'quota.heading': 'Plan quotas',
  'quota.five-hour': '5-hour window',
  'quota.seven-day': '7-day window',
  'quota.used': '{used}% used',
  'quota.resets': 'resets in {duration}',
  'quota.expired': 'reset since the last reading: usage not known',
  'quota.read': 'read {age} ago',
  'quota.none': 'No usage figures yet. They come from sessions started with Dranops.',
  'figure.usd': '${amount}',
  'figure.usd-small': '<$0.01',
  'figure.percent': '{value}%',
  'time.under-minute': 'under a minute',
  'time.seconds': '{n}s',
  'time.minutes': '{n}m',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.hours-minutes': '{h}h {m}m',
  'time.days-hours': '{d}d {h}h',
  'time.ago': '{age} ago',
  'shortcut.longest-wait': 'Go to the longest wait',
  'shortcut.nothing': 'Nothing is waiting for you.',
  'settings.language': 'Language',
  'language.en': 'English',
  'language.fr': 'Français',
  'note.distro-stopped':
    'WSL distribution {distro} is stopped: sessions running inside it are not shown.',
  'error.pass': 'Could not read the sessions: {reason}. The figures shown are older.',
  'error.gone': 'This instance is no longer known.',
  'error.terminal': 'Could not open a terminal: {reason}',
  'error.windows-only': 'Opening a terminal works on Windows only in this version.',
  'error.no-instance': 'Only instances started with Dranops can be opened in a terminal.',
  'error.no-node': 'Node.js was not found on the PATH; it runs the hooks of the session.',
  'error.demo': 'Not available in demo mode.',
  'error.store': 'Could not save the change: {reason}',
  'notify.title': '{label} needs you',
  'notify.unread-title': '{label} answered',
  'menu.view': 'View',
  'menu.longest-wait': 'Go to the longest wait',
  'menu.reload': 'Reload',
  'menu.quit': 'Quit',
} as const;

export type MessageKey = keyof typeof en;

export const fr: Record<MessageKey, string> = {
  'app.title': 'Dranops',
  'app.demo': 'Mode démo : données fabriquées, aucun agent n’est lancé.',
  'app.loading': 'Lecture des sessions…',
  'projects.heading': 'Projets',
  'projects.all': 'Tous les projets',
  'projects.empty': 'Aucun projet. Ajoutez-en un avec : dranops project add <dossier>',
  'tickets.heading': 'Tickets',
  'tickets.empty': 'Aucun ticket ici.',
  'ticket.open': 'ouvert',
  'ticket.closed': 'fermé',
  'ticket.start': 'Lancer dans un terminal',
  'instances.heading': 'Instances',
  'instances.empty': 'Aucune session d’agent.',
  'group.needs-you': 'Vous attendent',
  'group.working': 'Au travail',
  'group.quiet': 'Au calme',
  'group.aside': 'Mises de côté ou terminées',
  'status.needs-you:permission': 'permission',
  'status.needs-you:question': 'question',
  'status.needs-you:interrupted': 'interrompue',
  'status.blocked': 'bloquée',
  'status.unread': 'non lue',
  'status.working': 'au travail',
  'status.idle': 'inactive',
  'status.ended': 'terminée',
  'status.sleeping': 'endormie',
  'status.archived': 'archivée',
  'status.untitled': 'Session sans titre',
  'detail.none': 'Choisissez une instance pour voir son détail.',
  'detail.status': 'État',
  'detail.reason': 'Raison',
  'detail.since': 'Depuis',
  'detail.project': 'Projet',
  'detail.ticket': 'Ticket',
  'detail.branch': 'Branche',
  'detail.folder': 'Dossier',
  'detail.environment': 'Tourne sur',
  'detail.session': 'Session',
  'detail.cost': 'Coût',
  'detail.context': 'Contexte',
  'detail.last-answer': 'Dernière réponse',
  'detail.no-answer': 'Pas encore de réponse.',
  'detail.open-terminal': 'Ouvrir dans un terminal',
  'detail.opened': 'Ouverte dans un terminal.',
  'ticket.started': 'Lancé dans un terminal.',
  'detail.none-value': '—',
  'reason.permission': 'demande la permission d’utiliser {tool}',
  'reason.permission-any': 'demande une permission',
  'reason.question': 'pose une question',
  'reason.interrupted': 'arrêtée au milieu d’un tour',
  'reason.unread': 'a répondu, pas encore lu',
  'reason.blocked': 'en échec : {detail}',
  'reason.background': '{detail} encore en cours',
  'quota.heading': 'Quotas du forfait',
  'quota.five-hour': 'Fenêtre de 5 heures',
  'quota.seven-day': 'Fenêtre de 7 jours',
  'quota.used': '{used} % utilisés',
  'quota.resets': 'remise à zéro dans {duration}',
  'quota.expired': 'remise à zéro depuis la dernière lecture : utilisation inconnue',
  'quota.read': 'lu il y a {age}',
  'quota.none':
    'Pas encore de chiffres d’utilisation. Ils viennent des sessions lancées avec Dranops.',
  'figure.usd': '{amount} $',
  'figure.usd-small': '<0,01 $',
  'figure.percent': '{value} %',
  'time.under-minute': 'moins d’une minute',
  'time.seconds': '{n} s',
  'time.minutes': '{n} min',
  'time.hours': '{n} h',
  'time.days': '{n} j',
  'time.hours-minutes': '{h} h {m} min',
  'time.days-hours': '{d} j {h} h',
  'time.ago': 'il y a {age}',
  'shortcut.longest-wait': 'Aller à l’attente la plus longue',
  'shortcut.nothing': 'Rien ne vous attend.',
  'settings.language': 'Langue',
  'language.en': 'English',
  'language.fr': 'Français',
  'note.distro-stopped':
    'La distribution WSL {distro} est arrêtée : les sessions qui y tournent ne sont pas affichées.',
  'error.pass': 'Lecture des sessions impossible : {reason}. Les chiffres affichés sont anciens.',
  'error.gone': 'Cette instance n’est plus connue.',
  'error.terminal': 'Impossible d’ouvrir un terminal : {reason}',
  'error.windows-only':
    'L’ouverture d’un terminal ne fonctionne que sous Windows dans cette version.',
  'error.no-instance':
    'Seules les instances lancées avec Dranops peuvent être ouvertes dans un terminal.',
  'error.no-node': 'Node.js est introuvable dans le PATH ; il exécute les hooks de la session.',
  'error.demo': 'Indisponible en mode démo.',
  'error.store': 'Impossible d’enregistrer la modification : {reason}',
  'notify.title': '{label} vous attend',
  'notify.unread-title': '{label} a répondu',
  'menu.view': 'Affichage',
  'menu.longest-wait': 'Aller à l’attente la plus longue',
  'menu.reload': 'Recharger',
  'menu.quit': 'Quitter',
};

const DICTIONARIES: Readonly<Record<Language, Readonly<Record<MessageKey, string>>>> = { en, fr };

/** Marks every translated text, so a test can find text that bypassed `t()`. */
export const PSEUDO_OPEN = '⟦';
export const PSEUDO_CLOSE = '⟧';

export type Params = Readonly<Record<string, string | number>>;

/** The text of `key` in `language`, with `{name}` placeholders filled. */
export function translate(
  language: Language,
  key: MessageKey,
  params: Params = {},
  pseudo = false,
): string {
  const template = DICTIONARIES[language][key];
  const text = template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
  return pseudo ? `${PSEUDO_OPEN}${text}${PSEUDO_CLOSE}` : text;
}

/** The placeholders of a template, sorted. */
export function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
}

export type Translate = (key: MessageKey, params?: Params) => string;

export function translator(language: Language, pseudo = false): Translate {
  return (key, params) => translate(language, key, params, pseudo);
}
