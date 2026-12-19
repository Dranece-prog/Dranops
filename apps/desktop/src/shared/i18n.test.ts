import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { en, fr, placeholders, translate, type MessageKey } from './i18n.js';

const src = fileURLToPath(new URL('..', import.meta.url));

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return sources(full);
    const code = /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return code && entry.name !== 'i18n.ts' ? [full] : [];
  });
}

const keys = Object.keys(en) as MessageKey[];

describe('translations', () => {
  it('uses every key somewhere in the app', () => {
    const code = sources(src)
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    // Keys built from a value (`language.${language}`, `settings.section.${section}`)
    // are listed by their prefix.
    const built = [...code.matchAll(/`([a-z-]+(?:\.[a-z-]+)*\.)\$\{/g)].map((m) => m[1] ?? '');
    const unused = keys.filter(
      (key) => !code.includes(`'${key}'`) && !built.some((prefix) => key.startsWith(prefix)),
    );
    expect(unused).toEqual([]);
  });

  it('has the same placeholders in both languages, and no empty text', () => {
    const mismatched = keys.filter(
      (key) => placeholders(en[key]).join() !== placeholders(fr[key]).join(),
    );
    expect(mismatched).toEqual([]);
    expect(keys.filter((key) => en[key].trim() === '' || fr[key].trim() === '')).toEqual([]);
  });

  it('fills placeholders and marks the text in pseudo mode', () => {
    expect(translate('en', 'quota.used', { used: 42 })).toBe('42% used');
    expect(translate('fr', 'quota.used', { used: 42 })).toBe('42 % utilisés');
    expect(translate('en', 'reason.permission', {})).toBe('asks permission to use {tool}');
    expect(translate('en', 'app.title', {}, true)).toBe('⟦Dranops⟧');
  });
});
