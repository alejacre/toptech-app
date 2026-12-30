// @vitest-environment node
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import fr from '../../../messages/fr.json';
import itMessages from '../../../messages/it.json';

const locales = [en, es, fr, itMessages];

function stringValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(stringValues);
}

function stringEntries(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => stringEntries(child, `${path}.${key}`));
}

// The vous pronoun, its possessives, and -ez verb forms (proposez, intégrez,
// contactez-nous); chez, assez and Pérez end in -ez but are not verbs.
const FRENCH_VOUS_FORM = /(?<!\p{L})(?:vous|votre|vos|\p{L}+ez)(?!\p{L})/giu;
const NOT_VOUS_VERBS = new Set(['chez', 'assez', 'pérez']);

function vousForms(text: string): string[] {
  return (text.match(FRENCH_VOUS_FORM) ?? []).filter((word) => !NOT_VOUS_VERBS.has(word.toLowerCase()));
}

describe('B2B locale quality', () => {
  it('uses ICU plurals for operational counts in every locale', () => {
    for (const messages of locales) expect(messages.b2b.common.resultCount).toContain('{count, plural,');
  });

  it('does not expose backend jargon in any locale or untranslated enrollment copy in Spanish and Italian', () => {
    for (const messages of locales) {
      expect(stringValues(messages.b2b).join(' ')).not.toMatch(/\bbackend\b/i);
    }
    expect(stringValues(es.b2b).join(' ')).not.toMatch(/\benrollment\b|\bbackend\b/i);
    expect(stringValues(itMessages.b2b).join(' ')).not.toMatch(/\benrollment\b|\bbackend\b/i);
  });

  it('states that organization invitations are emailed and still require the matching account in every locale', () => {
    expect(es.b2b.organization.members.deliveryNote).toMatch(/Se enviará un email.*mismo email/);
    expect(en.b2b.organization.members.deliveryNote).toMatch(/email.*same email/i);
    expect(fr.b2b.organization.members.deliveryNote).toMatch(/e-mail.*même adresse/i);
    expect(itMessages.b2b.organization.members.deliveryNote).toMatch(/email.*stessa email/i);
  });

  it('addresses the French enterprise reader with tu, like the page subtitle', () => {
    const enterpriseCopy = [
      ...stringEntries(fr.pages.enterprise, 'pages.enterprise'),
      ...stringEntries(fr.pages.pricing.enterprise, 'pages.pricing.enterprise'),
      ...stringEntries(fr.metadata.enterprise, 'metadata.enterprise'),
    ];
    expect(fr.pages.enterprise.subtitle).toMatch(/^Tes /);
    expect(enterpriseCopy.length).toBeGreaterThan(30);
    const vousCopy = enterpriseCopy.flatMap(([key, text]) => {
      const forms = vousForms(text);
      return forms.length > 0 ? [`${key}: ${forms.join(', ')}`] : [];
    });
    expect(vousCopy).toEqual([]);
  });

  it('keeps revoke and export guidance when new organization-progress grants are paused', () => {
    expect(es.pages.profile.organizationPrivacy.grantingDisabled).toMatch(
      /nuevos consentimientos.*revocando.*exportando/i,
    );
    expect(en.pages.profile.organizationPrivacy.grantingDisabled).toMatch(/new consents.*revoke.*export/i);
    expect(fr.pages.profile.organizationPrivacy.grantingDisabled).toMatch(
      /nouveaux consentements.*révoquer.*exporter/i,
    );
    expect(itMessages.pages.profile.organizationPrivacy.grantingDisabled).toMatch(
      /nuovi consensi.*revocare.*esportare/i,
    );
  });
});
