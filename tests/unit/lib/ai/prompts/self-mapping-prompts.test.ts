// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getSelfMappingSystemPrompt, getSelfMappingUserPrompt } from '@/lib/ai/prompts/self-mapping-prompts';
import { SELF_MAPPING_TOOL } from '@/lib/ai/prompts/self-mapping-tool';
import { buildSelfMappingJobParams } from '@/lib/ai/client';

const preferences = {
  wants: 'Trabajar con personas y tecnología',
  avoid: 'Turnos de tarde y ventas a puerta fría',
  workMode: 'hybrid' as const,
  location: 'Madrid',
  targetSalary: 38000,
  currencyCode: 'EUR',
};

describe('Self Mapping prompts', () => {
  it.each(['es', 'en', 'fr', 'it'] as const)('%s: forbids naming real people and asks for job titles', (locale) => {
    const prompt = getSelfMappingSystemPrompt(locale);
    expect(prompt).toContain('contactTitles');
    expect(prompt).toContain('submit_self_mapping');
    expect(prompt.length).toBeGreaterThan(800);
  });

  it('wraps the CV and the preferences as user content', () => {
    const prompt = getSelfMappingUserPrompt({
      locale: 'es',
      cv: 'Profesora de primaria 8 años',
      preferences,
      discarded: [],
    });
    expect(prompt).toMatch(/<CANDIDATE_CV>[\s\S]*Profesora de primaria 8 años[\s\S]*<\/CANDIDATE_CV>/);
    expect(prompt).toContain('Turnos de tarde y ventas a puerta fría');
    expect(prompt).toContain('38000 EUR');
    expect(prompt).not.toContain('DISCARDED');
  });

  it('lists every discarded role with its reason so the recompute avoids them', () => {
    const prompt = getSelfMappingUserPrompt({
      locale: 'en',
      cv: 'Teacher',
      preferences,
      discarded: [{ title: 'Vocational teacher', reason: 'I do not want to go back to teaching' }],
    });
    expect(prompt).toMatch(/<DISCARDED_ROLES>[\s\S]*Vocational teacher[\s\S]*I do not want to go back to teaching/);
  });

  it('builds a forced-tool job with bounded tokens', () => {
    const params = buildSelfMappingJobParams({ locale: 'es', cv: 'CV', preferences, discarded: [] });
    expect(params.toolChoiceType).toBe('tool');
    expect(params.toolChoiceName).toBe(SELF_MAPPING_TOOL.name);
    expect(JSON.parse(params.toolDefinition).name).toBe('submit_self_mapping');
    expect(params.maxTokens).toBeLessThanOrEqual(16000);
  });
});

describe('Self Mapping role spread', () => {
  it.each(['es', 'en', 'fr', 'it'] as const)('%s: forbids near-duplicate roles and caps the obvious ones', (locale) => {
    const prompt = getSelfMappingSystemPrompt(locale);
    expect(prompt).toContain('"Frontend Developer"');
    expect(prompt).toMatch(/85/);
  });
});

describe('Self Mapping recompute prompt', () => {
  it('lists the roles that stay so the model only proposes new, different ones', () => {
    const prompt = getSelfMappingUserPrompt({
      locale: 'es',
      cv: 'CV',
      preferences,
      discarded: [{ title: 'Profesor de FP', reason: 'No' }],
      keep: ['Customer Success Manager'],
    });
    expect(prompt).toMatch(/<CURRENT_ROLES>[\s\S]*Customer Success Manager[\s\S]*<\/CURRENT_ROLES>/);
  });

  it.each(['es', 'en', 'fr', 'it'] as const)('%s: explains the recompute in the system prompt', (locale) => {
    expect(getSelfMappingSystemPrompt(locale)).toContain('<CURRENT_ROLES>');
  });
});
