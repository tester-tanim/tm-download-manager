import { describe, expect, it } from 'vitest';
import { resolveLanguage, setLanguage, t } from '../src/shared/i18n';
import { normalizeState } from '../src/shared/settings';

describe('extension texts', () => {
  it('substitutes values', () => {
    setLanguage('en');
    expect(t('sentMany', '3')).toBe('Sent 3 items to TM Download Manager');
    expect(t('captureMimeTypesHint', ['/', '-', '*'])).toBe('One per line. Entries ending in /, - or * are prefixes.');
  });

  it('shows English for a language it has no catalog for', () => {
    expect(resolveLanguage('de', 'fr-FR')).toBe('en');
    expect(resolveLanguage('', 'en-US')).toBe('en');
    expect(resolveLanguage(undefined, undefined)).toBe('en');
  });

  it('preserves the app language in normalized extension state', () => {
    expect(normalizeState({ language: 'de' }).language).toBe('de');
    expect(normalizeState({}).language).toBeUndefined();
  });
});
