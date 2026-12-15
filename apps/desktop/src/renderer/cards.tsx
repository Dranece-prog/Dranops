// Proposals from agents, waiting for the user. Nothing an agent proposes
// happens before the user reviews it in the usual form and confirms it there.

import type { AgentDraft, CardView, LaunchChoice } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { emptyForm, type ServiceForm, type VariableRow } from './services.js';
import { Data } from './views.js';

const text = (card: CardView, name: string): string | undefined => {
  const value = card.proposal[name];
  return typeof value === 'string' ? value : undefined;
};
const texts = (card: CardView, name: string): readonly string[] | undefined => {
  const value = card.proposal[name];
  return Array.isArray(value) ? (value as readonly string[]) : undefined;
};

/** The launch card's choices from a proposed start. */
export function cardChoice(card: CardView): LaunchChoice {
  const choice: Record<string, unknown> = {};
  for (const name of [
    'project',
    'ticket',
    'scope',
    'branch',
    'agent',
    'model',
    'effort',
    'prompt',
  ]) {
    const value = text(card, name);
    if (value !== undefined) choice[name] = value;
  }
  const more = texts(card, 'add_projects');
  if (more !== undefined) choice.addProjects = more;
  // What a master proposes starts as its child.
  if (card.fromRole === 'master' && card.fromKey !== undefined) choice.master = card.fromKey;
  return choice;
}

/** The agent form's fields from a proposed agent. */
export function cardDraft(card: CardView): AgentDraft {
  const draft: Record<string, unknown> = { name: text(card, 'name') ?? '' };
  for (const name of ['project', 'folder', 'description', 'prompt', 'model']) {
    const value = text(card, name);
    if (value !== undefined) draft[name] = value;
  }
  const tools = texts(card, 'tools');
  if (tools !== undefined) draft.tools = tools;
  return draft as unknown as AgentDraft;
}

/** The service editor's fields from a proposed service: a secret's value is the user's to type. */
export function cardService(card: CardView): ServiceForm {
  const health = text(card, 'health');
  const waitPort = text(card, 'wait_port');
  const plain = (texts(card, 'variables') ?? []).flatMap((line): VariableRow[] => {
    const at = line.indexOf('=');
    if (at <= 0) return [];
    return [
      { name: line.slice(0, at).trim(), value: line.slice(at + 1), secret: false, kept: false },
    ];
  });
  const secret = (texts(card, 'secret_variables') ?? []).map((name): VariableRow => ({
    name,
    value: '',
    secret: true,
    kept: false,
  }));
  return {
    ...emptyForm(),
    name: text(card, 'name') ?? '',
    command: text(card, 'command') ?? '',
    cwd: text(card, 'cwd') ?? '',
    projectKey: text(card, 'project') ?? '',
    start: text(card, 'start') === 'startup' ? 'startup' : 'manual',
    port: text(card, 'port') ?? '',
    health: health === 'port' || health === 'output' || health === 'command' ? health : 'process',
    pattern: text(card, 'pattern') ?? '',
    check: text(card, 'check') ?? '',
    ...(waitPort !== undefined ? { wait: 'port' as const, waitPort } : {}),
    variables: [...plain, ...secret],
  };
}

const KIND_KEY = {
  dispatch: 'cards.kind-dispatch',
  agent: 'cards.kind-agent',
  sync: 'cards.kind-sync',
  workflow: 'cards.kind-workflow',
  service: 'cards.kind-service',
  command: 'cards.kind-command',
} as const;

/** The server a command card's command runs on; undefined for the local shell. */
export function cardServer(card: CardView): string | undefined {
  return text(card, 'server');
}

/** Where a command card's command runs: its server, or the local shell. */
function commandTarget(card: CardView, t: Translate): string {
  return cardServer(card) ?? t('support.local');
}

/** A proposed command, shown in full: the user reads what one click types. */
function CommandProposal({ card, t }: { readonly card: CardView; readonly t: Translate }) {
  const writes = text(card, 'class') !== 'read';
  return (
    <>
      <pre className="command" data-data="">
        {text(card, 'command') ?? ''}
      </pre>
      <p>
        <span className={writes ? 'tag writes' : 'tag'}>
          {writes ? t('support.writes') : t('support.reads')}
        </span>
      </p>
    </>
  );
}

export function CardsStrip({
  cards,
  t,
  onReview,
  onReject,
}: {
  readonly cards: readonly CardView[];
  readonly t: Translate;
  readonly onReview: (card: CardView) => void;
  readonly onReject: (card: CardView) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <section className="cards" aria-label={t('cards.heading')}>
      <h2>
        {t('cards.heading')}{' '}
        <span className="badge" data-data="">
          {cards.length}
        </span>
      </h2>
      <ul>
        {cards.map((card) => (
          <li key={card.id}>
            <span className="tag">{t(KIND_KEY[card.kind])}</span>{' '}
            {card.fromRole !== undefined && (
              <>
                <span className="tag">{t(`role.${card.fromRole}`)}</span>{' '}
              </>
            )}
            {card.from !== undefined && (
              <span className="muted">
                <Data>{card.from}</Data>
              </span>
            )}
            <p>
              <Data>{card.reason}</Data>
            </p>
            {card.kind === 'command' ? (
              <CommandProposal card={card} t={t} />
            ) : (
              <p className="proposal">
                <Data>
                  {Object.entries(card.proposal)
                    .map(
                      ([name, value]) =>
                        `${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`,
                    )
                    .join(' · ')}
                </Data>
              </p>
            )}
            <button
              type="button"
              className="action primary"
              onClick={() => {
                onReview(card);
              }}
            >
              {card.kind === 'sync'
                ? t('cards.sync')
                : card.kind === 'workflow'
                  ? t('cards.apply')
                  : card.kind === 'command'
                    ? t('support.run', { server: commandTarget(card, t) })
                    : t('cards.review')}
            </button>{' '}
            <button
              type="button"
              className="action"
              onClick={() => {
                onReject(card);
              }}
            >
              {t('cards.reject')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
