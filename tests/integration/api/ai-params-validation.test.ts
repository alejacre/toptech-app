// @vitest-environment node
/**
 * Validates that all AI param builders produce consistent configs:
 * - toolChoiceName matches the tool definition's name
 * - userMessage is valid JSON array
 * - systemPrompt is non-empty
 * - All prompt locales reference correct tool names
 */
import { describe, it, expect } from 'vitest';

// Param builders (real, no mocks)
import {
  buildCVRoastJobParams,
  buildSalaryJobParams,
  buildLinkedInProfileJobParams,
  buildLinkedInScreenshotJobParams,
  buildCoverLetterJobParams,
  buildResumeJobParams,
  buildOnboardingProfileJobParams,
  buildOnboardingFollowUpJobParams,
  buildExtractJobParams,
  type AiJobParams,
} from '@/lib/ai/client';

// Prompt generators (for tool name validation across locales)
import { getResumeBuilderSystemPrompt } from '@/lib/ai/prompts/resume-builder-prompts';
import { buildVoiceInterviewAnalysisJobParams } from '@/lib/ai/prompts/mock-interview/voice-analysis';
import { routing } from '@/i18n/routing';

const LOCALES = ['es', 'en', 'fr'] as const;
const SALARY_LOCALES = ['es', 'en', 'fr', 'it'] as const;

function validateParams(params: AiJobParams, expectedToolName: string) {
  // Tool definition parses and name matches
  const tool = JSON.parse(params.toolDefinition);
  expect(tool.name).toBe(expectedToolName);

  // toolChoiceName matches (when type is 'tool')
  if (params.toolChoiceType === 'tool') {
    expect(params.toolChoiceName).toBe(expectedToolName);
  }

  // userMessage is valid JSON array
  const content = JSON.parse(params.userMessage);
  expect(Array.isArray(content)).toBe(true);
  expect(content.length).toBeGreaterThan(0);

  // systemPrompt is non-empty
  expect(params.systemPrompt.length).toBeGreaterThan(10);

  // maxTokens and temperature are sane
  expect(params.maxTokens).toBeGreaterThan(0);
  expect(params.temperature).toBeGreaterThanOrEqual(0);
  expect(params.temperature).toBeLessThanOrEqual(1);
}

describe('AI param builders: tool name consistency', () => {
  it('cvRoast params match submit_cv_analysis', () => {
    for (const locale of LOCALES) {
      const params = buildCVRoastJobParams({
        cvContent: 'Test CV content with skills and experience',
        brutalityLevel: 'honest',
        locale,
      });
      validateParams(params, 'submit_cv_analysis');
      expect(JSON.parse(params.toolDefinition)).toMatchObject({
        strict: true,
        input_schema: { additionalProperties: false },
      });
    }
  });

  it('cvRoast params include deterministic date facts and trust guardrails', () => {
    const params = buildCVRoastJobParams({
      cvContent: 'Experiencia: marzo 2026 - junio 2026',
      brutalityLevel: 'savage',
      locale: 'es',
      referenceDate: new Date(2026, 7, 23, 12),
    });

    expect(params.systemPrompt).toContain('REFERENCE_DATE_ISO: 2026-08-23');
    expect(params.systemPrompt).toContain('"marzo 2026" => PAST');
    expect(params.systemPrompt).toContain('"junio 2026" => PAST');
    // The guardrails are one English set for every locale (ADR 0017).
    expect(params.systemPrompt).toContain('Never use age, gender');
    expect(params.systemPrompt).toContain('Never accuse the person');
    expect(params.systemPrompt.startsWith('IDIOMA DE SALIDA: español')).toBe(true);
    expect(params.temperature).toBe(0.3);
  });

  it('cvRoast params keep the image prompt but drop the bytes when the image lives in storage', () => {
    const cvImage = { base64: 'QUJD', mediaType: 'image/jpeg' as const, totalPages: 2 };
    const base = {
      cvContent: 'Experiencia en Amazon',
      brutalityLevel: 'honest' as const,
      locale: 'es' as const,
    };

    const inline = buildCVRoastJobParams({ ...base, cvImage });
    const stored = buildCVRoastJobParams({ ...base, cvImage, inlineImage: false });

    expect(JSON.parse(inline.userMessage).map((part: { type: string }) => part.type)).toEqual(['image', 'text']);
    expect(JSON.parse(stored.userMessage).map((part: { type: string }) => part.type)).toEqual(['text']);
    expect(stored.userMessage).not.toContain('QUJD');
    // The prompt still evaluates the visual design and knows the page count.
    expect(stored.systemPrompt).toBe(inline.systemPrompt);
    expect(JSON.parse(stored.userMessage)[0].text).toBe(JSON.parse(inline.userMessage)[1].text);
  });

  it('salary params match submit_salary_analysis', () => {
    for (const locale of SALARY_LOCALES) {
      const params = buildSalaryJobParams({
        role: 'Senior Software Engineer',
        companyOrSector: 'Tech',
        location: 'Madrid',
        yearsExperience: 8,
        level: 'senior',
        workMode: 'hybrid',
        countryCode: 'ES',
        currencyCode: 'EUR',
        payPeriod: 'monthly',
        currentSalary: 72_500,
        locale,
      });
      validateParams(params, 'submit_salary_analysis');
      expect(params.userMessage).toContain('72500 EUR');
      expect(params.userMessage).toContain('monthly');
      expect(params.salaryContext).toMatchObject({
        countryCode: 'ES',
        currencyCode: 'EUR',
        payPeriod: 'monthly',
        currentSalary: 72_500,
        locale,
      });
    }
  });

  it('salary params omit optional location while preserving the authoritative market', () => {
    const params = buildSalaryJobParams({
      role: 'Backend Engineer',
      companyOrSector: '',
      location: '',
      yearsExperience: 5,
      level: 'senior',
      workMode: 'hybrid',
      countryCode: 'CH',
      currencyCode: 'CHF',
      payPeriod: 'annual',
      locale: 'en',
    });

    expect(params.userMessage).toContain('CH');
    expect(params.userMessage).toContain('CHF');
    expect(params.userMessage).not.toContain('City/Region');
    expect(params.salaryContext).toMatchObject({ countryCode: 'CH', location: '' });
  });

  it('linkedIn profile params match submit_linkedin_analysis', () => {
    for (const locale of LOCALES) {
      const params = buildLinkedInProfileJobParams({
        pdfContent: 'LinkedIn profile text content',
        locale,
      });
      validateParams(params, 'submit_linkedin_analysis');
    }
  });

  it('linkedIn profile params with a screenshot keep userMessage text-only (image rides in storage)', () => {
    const params = buildLinkedInProfileJobParams({
      pdfContent: 'LinkedIn profile text content',
      hasScreenshot: true,
      locale: 'en',
    });
    const content = JSON.parse(params.userMessage) as { type: string; text?: string }[];
    expect(content.map((part) => part.type)).toEqual(['text']);
    expect(content[0].text).toContain('screenshot of the profile');
  });

  it('linkedIn screenshot params match submit_linkedin_analysis', () => {
    for (const locale of LOCALES) {
      const params = buildLinkedInScreenshotJobParams({ locale });
      validateParams(params, 'submit_linkedin_analysis');
    }
  });

  it('voice interview analysis params match submit_voice_interview_analysis', () => {
    for (const locale of routing.locales) {
      const params = buildVoiceInterviewAnalysisJobParams({
        company: 'amazon',
        companyName: 'Amazon',
        role: 'Product Manager',
        interviewType: 'mixed',
        locale,
        transcript: [
          { speaker: 'interviewer', text: 'Tell me about yourself.' },
          { speaker: 'candidate', text: 'I lead a team of five product managers.' },
        ],
      });
      validateParams(params, 'submit_voice_interview_analysis');
    }
  });

  it('coverLetter params match generate_cover_letter', () => {
    for (const locale of LOCALES) {
      const params = buildCoverLetterJobParams({
        company: 'Google',
        role: 'SWE',
        jobDescription: 'Build scalable systems',
        cvContent: 'Experienced engineer...',
        tone: 'professional',
        locale,
      });
      validateParams(params, 'generate_cover_letter');
    }
  });

  it('resumeBuilder params match generate_resume_suggestions', () => {
    const roast = {
      sections: [{ name: 'Experience', score: 6, verdict: 'Needs more metrics' }],
      quickWins: [{ action: 'Add numbers', after: 'Led team of 5', impact: 'high' }],
      hardTruths: ['No metrics anywhere'],
      atsScore: { score: 45, keywordsFound: ['Python'], keywordsMissing: ['AWS'] },
      overallScore: 52,
    };
    for (const locale of LOCALES) {
      const params = buildResumeJobParams({ cvText: 'My CV content', roast }, locale, new Date('2026-08-24T12:00:00'));
      validateParams(params, 'generate_resume_suggestions');
      expect(params.userMessage).toContain('<REFERENCE_DATE_ISO>\\n2026-08-24\\n</REFERENCE_DATE_ISO>');
    }
  });

  it('resumeBuilder marks confirmed answers and unanswered placeholders with provenance', () => {
    const roast = {
      sections: [{ name: 'Experience', score: 6, verdict: 'Needs clarification' }],
      quickWins: [{ action: 'Clarify overlap', after: '[employment type]', impact: 'high' }],
      hardTruths: ['Employment overlap is unexplained'],
      atsScore: { score: 45, keywordsFound: ['TypeScript'], keywordsMissing: ['AWS'] },
      overallScore: 52,
    };
    const params = buildResumeJobParams({
      cvText: 'Collaborated with the product team.',
      roast,
      userAnswers: [{ id: 'q1', question: 'Responsibility?', answer: 'Individual contributor' }],
      unansweredPlaceholders: [{ question: 'Employment type?', placeholder: '[freelance/part-time/error - specify]' }],
    });

    expect(params.userMessage).toContain('<USER_CONFIRMED_FACTS>');
    expect(params.userMessage).toContain('<UNANSWERED_PLACEHOLDERS>');
    expect(params.systemPrompt).toContain('Trata el roast como crítica');
  });

  it('resumeBuilder excludes hypothetical roast rewrites from the factual rewrite prompt', () => {
    const params = buildResumeJobParams({
      cvText: 'Colaboré con el equipo de producto.',
      roast: {
        sections: [
          {
            name: 'Experiencia',
            score: 5,
            verdict: 'Falta concreción.',
            rewrite: 'Lideré la estrategia de producto.',
          },
        ],
        quickWins: [
          {
            action: 'Aclara el alcance',
            before: 'Colaboré',
            after: 'Proyecto freelance liderado de extremo a extremo',
            impact: 'critical',
          },
        ],
        hardTruths: [],
        atsScore: { score: 50, keywordsFound: [], keywordsMissing: [] },
        overallScore: 50,
      },
    });

    expect(params.userMessage).toContain('Falta concreción.');
    expect(params.userMessage).toContain('Aclara el alcance');
    expect(params.userMessage).not.toContain('Lideré la estrategia de producto.');
    expect(params.userMessage).not.toContain('Proyecto freelance liderado de extremo a extremo');
  });

  it('onboarding profile params match generate_profile_summary', () => {
    const params = buildOnboardingProfileJobParams({
      responses: [{ question: 'What is your role?', response: 'Data Scientist', responseMethod: 'text' }],
    });
    validateParams(params, 'generate_profile_summary');
  });

  it('onboarding follow-up params match generate_onboarding_follow_ups', () => {
    const params = buildOnboardingFollowUpJobParams({
      initialResponse: 'I want to transition into tech',
    });
    validateParams(params, 'generate_onboarding_follow_ups');
  });

  it('extractJob params match extract_job_data', () => {
    const params = buildExtractJobParams({
      content: 'We are hiring a Senior SWE at Google in NYC. Remote OK.',
    });
    validateParams(params, 'extract_job_data');
    // extractJob uses toolChoiceType 'any', not 'tool'
    expect(params.toolChoiceType).toBe('any');
  });
});

describe('AI prompt tool name references across locales', () => {
  it('resume-builder prompts reference correct tool name in all locales', () => {
    for (const locale of LOCALES) {
      const prompt = getResumeBuilderSystemPrompt(locale);
      // Should NOT contain the old wrong name
      expect(prompt).not.toContain('submit_resume_improvements');
      // Should contain the correct name
      expect(prompt).toContain('generate_resume_suggestions');
    }
  });
});

describe('Salary range clamping (unit)', () => {
  // Test the clamping logic directly by importing from convex
  // Since clampRange is not exported, we test via the full flow:
  // build params + validate the tool schema constraints

  it('salary tool schema requires baseRange, totalCompRange, byCompanyType', () => {
    const params = buildSalaryJobParams({
      role: 'Data Scientist',
      companyOrSector: 'Tech',
      location: 'Madrid',
      yearsExperience: 5,
      level: 'mid',
      workMode: 'remote',
      countryCode: 'CA',
      currencyCode: 'CAD',
      payPeriod: 'annual',
    });

    const tool = JSON.parse(params.toolDefinition);
    const required = tool.input_schema.required;
    expect(required).toContain('baseRange');
    expect(required).toContain('totalCompRange');
    expect(required).toContain('byCompanyType');
    expect(required).toContain('negotiationTips');
    expect(required).toContain('marketContext');
    expect(required).toContain('narrative');
    expect(required).toContain('disclaimer');
  });

  it('salary system prompt contains range constraint rules', () => {
    for (const locale of SALARY_LOCALES) {
      const params = buildSalaryJobParams({
        role: 'SWE',
        companyOrSector: 'Tech',
        location: 'New York',
        yearsExperience: 3,
        level: 'junior',
        workMode: 'remote',
        countryCode: 'US',
        currencyCode: 'USD',
        payPeriod: 'hourly',
        locale,
      });
      expect(params.systemPrompt).toContain('1.30');
      expect(params.systemPrompt).toContain('1.40');
      expect(params.systemPrompt).not.toContain('20,000');
      expect(params.systemPrompt).not.toContain('España');
      expect(params.userMessage).toContain('US');
      expect(params.userMessage).toContain('USD');
      expect(params.userMessage).toContain('hourly');
      expect(params.userMessage).toMatch(/base/i);
      expect(params.userMessage).toMatch(/total/i);
      expect(params.toolDefinition).not.toContain('€');
    }
  });
});
