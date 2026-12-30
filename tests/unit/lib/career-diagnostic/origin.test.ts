// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  diagnosticSourceLabel,
  normalizeOrigin,
  proPlanHref,
  readDiagnosticOrigin,
  withUtm,
} from '@/lib/career-diagnostic/origin';

const OWN_HOST = 'www.toptech.es';

describe('readDiagnosticOrigin', () => {
  it('reads the UTM parameters, the external referrer host and the landing path from the URL', () => {
    const origin = readDiagnosticOrigin(
      'https://www.toptech.es/diagnostico?utm_source=LinkedIn&utm_medium=social&utm_campaign=Diag%20Oct&utm_content=post1&utm_term=cv&gclid=abc',
      'https://www.linkedin.com/feed/',
      OWN_HOST,
      null,
    );
    expect(origin).toEqual({
      utm_source: 'linkedin',
      utm_medium: 'social',
      utm_campaign: 'diag oct',
      utm_content: 'post1',
      utm_term: 'cv',
      referrer: 'www.linkedin.com',
      landingPath: '/diagnostico',
    });
  });

  it('ignores internal referrers', () => {
    const origin = readDiagnosticOrigin('https://www.toptech.es/diagnostico', 'https://toptech.es/', OWN_HOST, null);
    expect(origin).toEqual({ landingPath: '/diagnostico' });
  });

  it('falls back to the stored first touch when the URL carries no campaign', () => {
    const stored = {
      touch: { source: 'youtube', medium: 'video', campaign: 'vsl', referrerHost: 'www.youtube.com', landingPath: '/' },
      capturedAt: 1,
    };
    expect(readDiagnosticOrigin('https://www.toptech.es/en/diagnostico', '', OWN_HOST, stored)).toEqual({
      utm_source: 'youtube',
      utm_medium: 'video',
      utm_campaign: 'vsl',
      referrer: 'www.youtube.com',
      landingPath: '/',
    });
  });

  it('prefers the URL campaign over the stored touch and survives a malformed stored value', () => {
    const stored = { touch: { source: 'youtube' }, capturedAt: 1 };
    expect(
      readDiagnosticOrigin('https://www.toptech.es/diagnostico?utm_source=web', '', OWN_HOST, stored).utm_source,
    ).toBe('web');
    expect(readDiagnosticOrigin('https://www.toptech.es/diagnostico', '', OWN_HOST, 'garbage')).toEqual({
      landingPath: '/diagnostico',
    });
  });
});

describe('normalizeOrigin', () => {
  it('keeps only known keys, caps labels and rejects hosts and paths that are not one', () => {
    expect(
      normalizeOrigin({
        utm_source: `  ${'X'.repeat(150)} `,
        referrer: 'https://evil.example/path',
        landingPath: '//evil.example',
        email: 'someone@example.com',
      }),
    ).toEqual({ utm_source: 'x'.repeat(100) });
    expect(normalizeOrigin({ landingPath: '/diagnostico?x=1', referrer: 'WWW.Google.com' })).toEqual({
      landingPath: '/diagnostico',
      referrer: 'www.google.com',
    });
  });
});

describe('proPlanHref', () => {
  it('points to the Pro plan on the pricing page and forwards the UTM parameters', () => {
    expect(proPlanHref({ utm_source: 'linkedin', utm_campaign: 'diag oct', referrer: 'x.com' })).toBe(
      '/pricing?plan=pro&utm_source=linkedin&utm_campaign=diag+oct',
    );
    expect(proPlanHref({})).toBe('/pricing?plan=pro');
  });
});

describe('withUtm', () => {
  it('forwards the UTM parameters to any internal path', () => {
    expect(withUtm('/salary', { utm_source: 'newsletter', landingPath: '/diagnostico/completo' })).toBe(
      '/salary?utm_source=newsletter',
    );
    expect(withUtm('/resources', {})).toBe('/resources');
  });
});

describe('diagnosticSourceLabel', () => {
  it('names a referral by its network, so one network is one funnel row', () => {
    expect(diagnosticSourceLabel({ referrer: 'www.linkedin.com' })).toBe('(referral: linkedin.com)');
    expect(diagnosticSourceLabel({ referrer: 'lnkd.in' })).toBe('(referral: linkedin.com)');
    expect(diagnosticSourceLabel({ referrer: 'l.instagram.com' })).toBe('(referral: instagram.com)');
    expect(diagnosticSourceLabel({ referrer: 'www.google.es' })).toBe('(referral: google.com)');
    expect(diagnosticSourceLabel({ utm_source: 'newsletter', referrer: 'lnkd.in' })).toBe('newsletter');
    expect(diagnosticSourceLabel({})).toBe('(direct)');
  });
});
