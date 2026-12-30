// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { skillSuggestions } from '@/lib/resume/skill-suggestions';

describe('skillSuggestions', () => {
  it('suggests the tools of the target role family, in any interface language', () => {
    expect(skillSuggestions('Analista de datos')).toEqual(expect.arrayContaining(['SQL', 'Power BI']));
    expect(skillSuggestions('Data analyst')).toEqual(expect.arrayContaining(['SQL', 'Power BI']));
    expect(skillSuggestions('Especialista en marketing digital')).toContain('Google Ads');
  });

  it('falls back to general office tools, without duplicates', () => {
    expect(skillSuggestions(undefined)).toEqual(['Excel', 'Google Workspace', 'Microsoft 365', 'Notion']);
    const list = skillSuggestions('Analista financiero de datos');
    expect(new Set(list).size).toBe(list.length);
  });
});
