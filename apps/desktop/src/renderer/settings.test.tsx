import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SCHEME_COLOURS, type ColourScheme, type SetupCheck } from '@dranops/core';

import type { ProjectView } from '../shared/contract.js';
import { en as english, fr as french, translator } from '../shared/i18n.js';
import {
  SETTINGS_SECTIONS,
  SettingsDialog,
  SetupList,
  WelcomeDialog,
  type SettingsProps,
} from './settings.js';

const en = translator('en');
const fr = translator('fr');
const noop = () => undefined;

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const GH_MISSING: SetupCheck = {
  area: 'github',
  subject: 'gh',
  state: 'missing',
  code: 'gh.missing',
  params: {},
};

const CHECKS: SetupCheck[] = [
  {
    area: 'tools',
    subject: 'agent',
    side: 'host',
    state: 'ok',
    code: 'agent.ok',
    params: { version: '2.1.0', path: 'C:\\tools\\agent.exe' },
  },
  { area: 'tools', subject: 'hooks', side: 'host', state: 'warn', code: 'hooks.never', params: {} },
  GH_MISSING,
  {
    area: 'projects',
    subject: 'WEB',
    state: 'ok',
    code: 'project.ok',
    params: { key: 'WEB', path: 'C:\\work\\web' },
  },
  {
    area: 'tickets',
    subject: 'WEB',
    state: 'missing',
    code: 'tickets.no-gh',
    params: { key: 'WEB', repo: 'example-owner/web-shop' },
  },
];

const HARBOUR = {
  name: 'Harbour',
  background: '#101418',
  foreground: '#d8dee9',
  ...Object.fromEntries(SCHEME_COLOURS.map((c) => [c, '#808080'])),
} as ColourScheme;

const PROJECT: ProjectView = {
  id: 'p1',
  key: 'WEB',
  name: 'web-shop',
  environment: 'host',
  path: 'C:\\work\\web',
};

const props = (extra: Partial<SettingsProps> = {}): SettingsProps => ({
  section: 'setup',
  setup: { checks: CHECKS },
  projects: [PROJECT],
  appearance: { theme: 'system' },
  language: 'en',
  quotaProbeMinutes: undefined,
  demo: false,
  t: en,
  onSection: noop,
  onClose: noop,
  onCheck: noop,
  onAppearance: noop,
  onImportScheme: noop,
  onLanguage: noop,
  onQuotaProbe: noop,
  onAddProject: noop,
  onOpenAgents: noop,
  ...extra,
});

describe('every check has its text', () => {
  it('in English and in French', () => {
    const codes = Object.keys(english).filter((key) => key.startsWith('setup.code.'));
    expect(codes.length).toBeGreaterThan(20);
    for (const key of codes) expect(Object.keys(french)).toContain(key);
  });
});

describe('SetupList', () => {
  it('shows each check with a glyph and says how to fix what is missing', () => {
    const shown = text(renderToStaticMarkup(<SetupList checks={CHECKS} t={en} />));
    expect(shown).toContain('✓ Agent CLI 2.1.0 (C:\\tools\\agent.exe)');
    expect(shown).toContain('✗ GitHub CLI');
    expect(shown).toContain('https://cli.github.com');
    expect(shown).toContain('gh auth login');
    expect(shown).toContain('! Hooks');
    expect(shown).toContain('dranops doctor --verify');
    expect(shown).toContain('example-owner/web-shop');
  });

  it('speaks French', () => {
    const shown = text(renderToStaticMarkup(<SetupList checks={[GH_MISSING]} t={fr} />));
    expect(shown).toContain('introuvable');
  });
});

describe('SettingsDialog', () => {
  it('has its sections, the chosen one shown', () => {
    const markup = renderToStaticMarkup(<SettingsDialog {...props()} />);
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-label="Settings"');
    const shown = text(markup);
    for (const name of ['Setup', 'Projects', 'Agents', 'Appearance', 'Integrations', 'Advanced']) {
      expect(shown).toContain(name);
    }
    expect(SETTINGS_SECTIONS).toHaveLength(6);
    expect(shown).toContain('Check again');
    expect(shown).toContain('GitHub CLI');
  });

  it('shows the theme, the colour scheme and the sound', () => {
    const shown = text(
      renderToStaticMarkup(
        <SettingsDialog
          {...props({
            section: 'appearance',
            appearance: {
              theme: 'dark',
              sound: false,
              scheme: HARBOUR,
            },
          })}
        />,
      ),
    );
    expect(shown).toContain('Theme');
    expect(shown).toContain('Harbour');
    expect(shown).toContain('Import a colour scheme');
    expect(shown).toContain('Sound with notifications');
  });

  it('lists the projects with their state, and offers to add one', () => {
    const shown = text(
      renderToStaticMarkup(<SettingsDialog {...props({ section: 'projects' })} />),
    );
    expect(shown).toContain('WEB');
    expect(shown).toContain('C:\\work\\web');
    expect(shown).toContain('Add a project folder');
  });

  it('shows the GitHub integration with its projects', () => {
    const shown = text(
      renderToStaticMarkup(<SettingsDialog {...props({ section: 'integrations' })} />),
    );
    expect(shown).toContain('GitHub');
    expect(shown).toContain('example-owner/web-shop');
  });

  it('says when the check is still running, or failed', () => {
    expect(
      text(renderToStaticMarkup(<SettingsDialog {...props({ setup: undefined })} />)),
    ).toContain('Checking');
    const failed = renderToStaticMarkup(
      <SettingsDialog {...props({ setup: { error: { key: 'error.no-node' } } })} />,
    );
    expect(failed).toContain('role="alert"');
  });
});

describe('WelcomeDialog', () => {
  it('says what is missing, and offers to configure, skip, or not show it again', () => {
    const shown = text(
      renderToStaticMarkup(
        <WelcomeDialog checks={CHECKS} t={en} onConfigure={noop} onSkip={noop} onDismiss={noop} />,
      ),
    );
    expect(shown).toContain('Welcome');
    expect(shown).toContain('GitHub CLI');
    expect(shown).not.toContain('Agent CLI 2.1.0');
    expect(shown).toContain('Configure');
    expect(shown).toContain('Skip');
    expect(shown).toContain("Don't show again");
  });

  it('says when everything is in place', () => {
    const shown = text(
      renderToStaticMarkup(
        <WelcomeDialog
          checks={CHECKS.filter((c) => c.state === 'ok')}
          t={en}
          onConfigure={noop}
          onSkip={noop}
          onDismiss={noop}
        />,
      ),
    );
    expect(shown).toContain('Everything Dranops needs is in place.');
  });
});
