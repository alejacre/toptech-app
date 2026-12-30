// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getQuestionsByCompany } from '@/lib/ai/prompts/mock-interview/questions';
import { BEHAVIORAL_QUESTIONS, EXTRA_QUESTIONS } from '@/lib/ai/prompts/mock-interview/question-bank';
import { COMPANY_TYPES, type CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import { LOCALES } from '@/i18n/locales';
import { SENIORITY_VALUES } from '@/lib/constants/form-options';

/**
 * Every answer of the public accessor, for each locale, company (plus an unknown
 * one, which falls back to general) and seniority level. With no level it returns
 * a company's whole bank, so this covers every question in every locale.
 */
function serializeEveryAnswer(): string {
  const answers: Record<string, unknown> = {};
  for (const locale of LOCALES) {
    for (const company of [...COMPANY_TYPES, 'unknown-company']) {
      for (const level of [undefined, ...SENIORITY_VALUES]) {
        answers[`${locale}/${company}/${level ?? 'none'}`] = getQuestionsByCompany(
          company as CompanyType,
          locale,
          level,
        );
      }
    }
  }
  for (const company of COMPANY_TYPES) answers[`default/${company}/none`] = getQuestionsByCompany(company);
  return JSON.stringify(answers);
}

describe('mock interview question bank', () => {
  it('answers exactly as the per-locale banks it replaced (335 calls, 3685 questions)', () => {
    // SHA-256 of serializeEveryAnswer() taken from the four per-locale files and
    // questions-extra.ts before they were merged into question-bank.ts. The JSON
    // string also pins key order and the absence of `type` on behavioral questions.
    const digest = createHash('sha256').update(serializeEveryAnswer()).digest('hex');
    expect(digest).toBe('af465504a745ba47727a98f8d327ff0812e8952eba9ec927cdfc9689a4184e3c');
  });

  it('keeps question ids unique across the whole bank', () => {
    const ids = [...Object.values(BEHAVIORAL_QUESTIONS), ...Object.values(EXTRA_QUESTIONS)].flat().map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has a non-empty text in every locale for every question', () => {
    for (const q of [...Object.values(BEHAVIORAL_QUESTIONS), ...Object.values(EXTRA_QUESTIONS)].flat()) {
      for (const locale of LOCALES) {
        expect(q.question[locale].trim(), `${q.id} question ${locale}`).not.toBe('');
        expect(q.category[locale].trim(), `${q.id} category ${locale}`).not.toBe('');
      }
    }
  });
});
