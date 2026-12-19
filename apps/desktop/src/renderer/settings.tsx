// The settings, as an overlay with sections: the setup check, the projects,
// the agents, the appearance, the integrations and the rest. And the welcome
// shown at the first launches, until the user asks it not to come back.

import { useEffect, useRef, type ReactNode } from 'react';

import {
  LANGUAGES,
  MIN_QUOTA_PROBE_MINUTES,
  THEMES,
  trackerSetupCommand,
  type Appearance,
  type CheckArea,
  type CheckState,
  type Language,
  type SetupCheck,
} from '@dranops/core';

import type { Message, ProjectView } from '../shared/contract.js';
import type { Translate } from '../shared/i18n.js';
import { Data } from './views.js';

export const SETTINGS_SECTIONS = [
  'setup',
  'projects',
  'agents',
  'appearance',
  'integrations',
  'advanced',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The setup check's answer: undefined while it runs. */
export type SetupResult =
  | { readonly checks: readonly SetupCheck[]; readonly error?: undefined }
  | { readonly error: Message; readonly checks?: undefined }
  | undefined;

/** A state by its glyph as well as its colour. */
export const CHECK_GLYPH: Readonly<Record<CheckState, string>> = {
  ok: '✓',
  warn: '!',
  missing: '✗',
};

const SUBJECT_KEY = {
  agent: 'setup.subject.agent',
  git: 'setup.subject.git',
  node: 'setup.subject.node',
  hooks: 'setup.subject.hooks',
  distro: 'setup.subject.distro',
  gh: 'setup.subject.gh',
  local: 'setup.subject.local',
} as const;

function subjectLabel(check: SetupCheck, t: Translate): string {
  if (check.area === 'tools' || check.area === 'github') {
    const key = SUBJECT_KEY[check.subject as keyof typeof SUBJECT_KEY] as
      (typeof SUBJECT_KEY)[keyof typeof SUBJECT_KEY] | undefined;
    if (key !== undefined) return t(key);
  }
  if (check.area === 'tickets' && check.subject === 'local') return t('setup.subject.local');
  return check.subject;
}

/** What a check found, in the user's language. */
export function checkMessage(check: SetupCheck, t: Translate): string {
  const params = { ...check.params };
  switch (check.code) {
    case 'agent.ok':
      return t('setup.code.agent.ok', {
        ...params,
        version: params.version ?? t('setup.version-unknown'),
      });
    case 'gh.ok':
      return t('setup.code.gh.ok', { version: params.version ?? '?' });
    case 'gh.missing':
      return check.state === 'missing'
        ? t('setup.code.gh.missing')
        : t('setup.code.gh.missing-optional');
    case 'tickets.tracker':
    case 'tickets.tracker-signed-out':
    case 'tickets.tracker-failed':
    case 'tickets.tracker-no-server':
    case 'tickets.tracker-unknown': {
      const service = params.service === 'asana' ? 'asana' : 'linear';
      return t(`setup.code.${check.code}`, {
        ...params,
        what: t(`setup.tracker.${service}`, { scope: params.scope ?? '' }),
        command: trackerSetupCommand(service),
      });
    }
    default:
      return t(`setup.code.${check.code}`, params);
  }
}

function heading(check: SetupCheck, t: Translate): string {
  if (check.area !== 'tools') return t(`setup.area.${check.area}`);
  const side = check.side ?? 'host';
  return side.startsWith('wsl:')
    ? t('setup.side.wsl', { distro: side.slice('wsl:'.length) })
    : t('setup.side.host');
}

function CheckLine({ check, t }: { readonly check: SetupCheck; readonly t: Translate }) {
  return (
    <li className={`check check-${check.state}`}>
      <span className="check-glyph" aria-label={t(`setup.state.${check.state}`)}>
        {CHECK_GLYPH[check.state]}
      </span>{' '}
      <strong>
        <Data>{subjectLabel(check, t)}</Data>
      </strong>{' '}
      <span>{checkMessage(check, t)}</span>
    </li>
  );
}

/** The checks, under one heading per side for the tools, then one per area. */
export function SetupList({
  checks,
  t,
  areas,
}: {
  readonly checks: readonly SetupCheck[];
  readonly t: Translate;
  /** Only these areas; all when absent. */
  readonly areas?: readonly CheckArea[];
}) {
  const groups: { title: string; checks: SetupCheck[] }[] = [];
  for (const check of checks) {
    if (areas !== undefined && !areas.includes(check.area)) continue;
    const title = heading(check, t);
    const last = groups.at(-1);
    if (last?.title === title) last.checks.push(check);
    else groups.push({ title, checks: [check] });
  }
  return (
    <div className="setup-list">
      {groups.map((group) => (
        <section key={group.title}>
          <h4>
            <Data>{group.title}</Data>
          </h4>
          <ul className="checks">
            {group.checks.map((check) => (
              <CheckLine
                key={`${check.area}-${check.subject}-${check.side ?? ''}`}
                check={check}
                t={t}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function SetupState({
  setup,
  t,
  areas,
}: {
  readonly setup: SetupResult;
  readonly t: Translate;
  readonly areas?: readonly CheckArea[];
}) {
  if (setup === undefined) return <p className="muted">{t('setup.checking')}</p>;
  if (setup.error !== undefined) {
    return (
      <p className="error" role="alert">
        {t(setup.error.key, setup.error.params)}
      </p>
    );
  }
  return <SetupList checks={setup.checks} t={t} {...(areas ? { areas } : {})} />;
}

export interface SettingsProps {
  readonly section: SettingsSection;
  readonly setup: SetupResult;
  readonly projects: readonly ProjectView[];
  readonly appearance: Appearance;
  readonly language: Language;
  readonly quotaProbeMinutes: number | undefined;
  readonly demo: boolean;
  readonly t: Translate;
  readonly onSection: (section: SettingsSection) => void;
  readonly onClose: () => void;
  /** Runs the setup check again. */
  readonly onCheck: () => void;
  readonly onAppearance: (appearance: Appearance) => void;
  readonly onImportScheme: () => void;
  readonly onLanguage: (language: Language) => void;
  readonly onQuotaProbe: (minutes: number | undefined) => void;
  readonly onAddProject: () => void;
  readonly onOpenAgents: () => void;
}

const PROBE_CHOICES = [undefined, 15, 30, 60, 120] as const;

function Section(props: SettingsProps): ReactNode {
  const { t, setup, appearance } = props;
  switch (props.section) {
    case 'setup':
      return (
        <>
          <SetupState setup={setup} t={t} />
          <div className="buttons">
            <button type="button" className="action" onClick={props.onCheck}>
              {t('setup.check-again')}
            </button>
          </div>
        </>
      );
    case 'projects':
      return (
        <>
          <p className="muted">{t('settings.projects.hint')}</p>
          {props.projects.length === 0 ? (
            <p className="empty">{t('settings.projects.none')}</p>
          ) : (
            <ul className="settings-projects">
              {props.projects.map((p) => {
                const check = setup?.checks?.find(
                  (c) => c.area === 'projects' && c.subject === p.key,
                );
                return (
                  <li key={p.id}>
                    <strong>
                      <Data>{p.key}</Data>
                    </strong>{' '}
                    <Data>{p.name}</Data>{' '}
                    <span className="muted">
                      <Data>{`${p.environment} ${p.path}`}</Data>
                    </span>
                    {check !== undefined && check.state !== 'ok' && (
                      <span className={`check-${check.state}`}>
                        {' '}
                        {CHECK_GLYPH[check.state]} {checkMessage(check, t)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="buttons">
            <button
              type="button"
              className="action"
              disabled={props.demo}
              onClick={props.onAddProject}
            >
              {t('settings.projects.add')}
            </button>
          </div>
        </>
      );
    case 'agents':
      return (
        <>
          <p className="muted">{t('settings.agents.hint')}</p>
          <div className="buttons">
            <button type="button" className="action" onClick={props.onOpenAgents}>
              {t('agents.open')}
            </button>
          </div>
          <SetupState setup={setup} t={t} areas={['roles']} />
        </>
      );
    case 'appearance':
      return (
        <>
          <label className="field">
            {t('settings.theme')}{' '}
            <select
              value={appearance.theme}
              onChange={(event) => {
                const theme = THEMES.find((th) => th === event.target.value);
                if (theme !== undefined) props.onAppearance({ ...appearance, theme });
              }}
            >
              {THEMES.map((theme) => (
                <option key={theme} value={theme}>
                  {t(`settings.theme.${theme}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            {t('settings.scheme')}{' '}
            <strong>
              {appearance.scheme ? (
                <Data>{appearance.scheme.name}</Data>
              ) : (
                t('settings.scheme.none')
              )}
            </strong>{' '}
            <button type="button" className="action" onClick={props.onImportScheme}>
              {t('settings.scheme.import')}
            </button>
            {appearance.scheme && (
              <>
                {' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    props.onAppearance({
                      theme: appearance.theme,
                      ...(appearance.sound !== undefined ? { sound: appearance.sound } : {}),
                    });
                  }}
                >
                  {t('settings.scheme.reset')}
                </button>
              </>
            )}
          </div>
          <label className="field">
            <input
              type="checkbox"
              checked={appearance.sound !== false}
              onChange={(event) => {
                props.onAppearance({ ...appearance, sound: event.target.checked });
              }}
            />{' '}
            {t('settings.sound')}
          </label>
          <label className="field">
            {t('settings.language')}{' '}
            <select
              value={props.language}
              onChange={(event) => {
                const next = LANGUAGES.find((l) => l === event.target.value);
                if (next !== undefined) props.onLanguage(next);
              }}
            >
              {LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {t(`language.${language}`)}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">{t('settings.glyphs')}</p>
        </>
      );
    case 'integrations':
      return (
        <>
          <h4>{t('settings.github')}</h4>
          <SetupState setup={setup} t={t} areas={['github', 'tickets']} />
          <p className="muted">{t('settings.github.hint')}</p>
        </>
      );
    case 'advanced':
      return (
        <>
          <label className="field">
            {t('settings.quota-probe')}{' '}
            <select
              value={
                props.quotaProbeMinutes === undefined ? 'off' : String(props.quotaProbeMinutes)
              }
              disabled={props.demo}
              onChange={(event) => {
                const value = event.target.value;
                props.onQuotaProbe(value === 'off' ? undefined : Number(value));
              }}
            >
              {[
                ...PROBE_CHOICES,
                ...(props.quotaProbeMinutes !== undefined &&
                !PROBE_CHOICES.some((m) => m === props.quotaProbeMinutes)
                  ? [props.quotaProbeMinutes]
                  : []),
              ].map((minutes) => (
                <option
                  key={minutes ?? 'off'}
                  value={minutes === undefined ? 'off' : String(minutes)}
                >
                  {minutes === undefined
                    ? t('settings.quota-probe.off')
                    : t('settings.quota-probe.every', { minutes })}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">
            {t('settings.quota-probe.hint', { minutes: MIN_QUOTA_PROBE_MINUTES })}
          </p>
        </>
      );
  }
}

export function SettingsDialog(props: SettingsProps) {
  const { t, onClose } = props;
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('keydown', close);
    };
  }, [onClose]);
  return (
    <div className="overlay" role="presentation">
      <div
        className="dialog settings"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.open')}
      >
        <nav className="settings-nav" aria-label={t('settings.open')}>
          {SETTINGS_SECTIONS.map((section) => (
            <button
              key={section}
              type="button"
              className={section === props.section ? 'settings-tab chosen' : 'settings-tab'}
              aria-current={section === props.section ? 'page' : undefined}
              onClick={() => {
                props.onSection(section);
              }}
            >
              {t(`settings.section.${section}`)}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          <h3>{t(`settings.section.${props.section}`)}</h3>
          <Section {...props} />
        </div>
        <div className="buttons settings-close">
          <button type="button" className="action" onClick={onClose}>
            {t('settings.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WelcomeDialog({
  checks,
  t,
  onConfigure,
  onSkip,
  onDismiss,
}: {
  readonly checks: readonly SetupCheck[];
  readonly t: Translate;
  readonly onConfigure: () => void;
  readonly onSkip: () => void;
  readonly onDismiss: () => void;
}) {
  const problems = checks.filter((c) => c.state !== 'ok');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  return (
    <div className="overlay" role="presentation">
      <div
        className="dialog welcome"
        role="dialog"
        aria-modal="true"
        aria-label={t('welcome.title')}
      >
        <h2>{t('welcome.title')}</h2>
        <p>{t('welcome.intro')}</p>
        {problems.length === 0 ? (
          <p>{t('welcome.fine')}</p>
        ) : (
          <>
            <p>{t('welcome.missing')}</p>
            <SetupList checks={problems} t={t} />
          </>
        )}
        <div className="buttons">
          <button ref={first} type="button" className="action primary" onClick={onConfigure}>
            {t('welcome.configure')}
          </button>
          <button type="button" className="action" onClick={onSkip}>
            {t('welcome.skip')}
          </button>
          <button type="button" className="action" onClick={onDismiss}>
            {t('welcome.dismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}
