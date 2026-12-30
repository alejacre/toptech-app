// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { extractOfferKeywords, matchOfferKeywords } from '@/lib/resume/offer-keywords';
import type { ResumeDocumentContent } from '../../../../convex/lib/resumeDocumentValidators';

const offer =
  'Buscamos Especialista en Marketing Digital para ecommerce de moda. Requisitos: experiencia con Google Ads y Meta Ads, SEO, Google Analytics, email marketing con Klaviyo, Shopify y reporting de KPI. Inglés B2. Valorable HubSpot y Hotjar.';

const cv: ResumeDocumentContent = {
  header: { headline: 'Especialista en marketing digital' },
  summary: 'Gestiono campañas de Meta Ads y Google Ads.',
  experiences: [{ company: 'Bellanatura', role: 'Marketing', bullets: ['Mejoré el SEO de la tienda online'] }],
  education: [],
  skills: ['Google Analytics', 'Canva'],
  languages: ['Ingles C1'],
  certifications: [],
  customSections: [],
};

describe('extractOfferKeywords', () => {
  it('finds known tools with their usual spelling and unknown capitalised tools', () => {
    const keywords = extractOfferKeywords(offer);
    expect(keywords).toEqual(
      expect.arrayContaining([
        'Google Ads',
        'Meta Ads',
        'SEO',
        'Google Analytics',
        'Klaviyo',
        'Shopify',
        'KPI',
        'HubSpot',
        'Hotjar',
        'Inglés',
      ]),
    );
  });

  it('matches on word boundaries and skips sentence words', () => {
    const keywords = extractOfferKeywords(offer);
    expect(keywords).not.toContain('Git'); // inside "Digital"
    expect(keywords).not.toContain('Buscamos');
    expect(keywords).not.toContain('Requisitos');
  });

  it('skips words that start a line or a bullet and keeps accented tools whole', () => {
    const keywords = extractOfferKeywords(
      'Requisitos:\nConocimientos de Excel\n- Dominio de Looker Studio\nUbicación: Madrid, con Odoo y Ñandú Analytics',
    );
    expect(keywords).not.toContain('Conocimientos');
    expect(keywords).not.toContain('Dominio');
    expect(keywords).not.toContain('Ubicaci');
    expect(keywords).toEqual(expect.arrayContaining(['Excel', 'Looker', 'Odoo', 'Ñandú']));
  });

  it('returns nothing for an empty offer', () => {
    expect(extractOfferKeywords('   ')).toEqual([]);
  });
});

describe('matchOfferKeywords', () => {
  it('splits what the CV already shows from what it does not, ignoring accents and case', () => {
    const match = matchOfferKeywords(cv, extractOfferKeywords(offer));
    expect(match.present).toEqual(
      expect.arrayContaining(['Google Ads', 'Meta Ads', 'SEO', 'Google Analytics', 'Inglés']),
    );
    expect(match.missing).toEqual(expect.arrayContaining(['Klaviyo', 'Shopify', 'HubSpot']));
    expect(match.pct).toBe(Math.round((match.present.length / (match.present.length + match.missing.length)) * 100));
  });
});
