import type { SupportedLocale } from '@/lib/ai/prompts/cv-roast-prompts';

interface StructuredProfile {
  sector?: string;
  seniorityLevel?: string;
  yearsOfExperience?: number;
  primaryObjective?: string;
  painPoints?: string[];
  jobSearchStatus?: string;
  keySkills?: string[];
  targetRole?: string;
}

interface MockProfileOptions {
  summary?: string;
  structuredProfile?: Partial<StructuredProfile>;
  locale?: SupportedLocale;
}

export function createMockProfile(overrides: MockProfileOptions = {}) {
  return {
    summary: overrides.summary ?? 'Senior engineer with 8 years of experience in full-stack development.',
    structuredProfile: {
      sector: 'Technology',
      seniorityLevel: 'senior',
      yearsOfExperience: 8,
      primaryObjective: 'Transition to engineering management',
      painPoints: ['Lack of leadership experience on paper', 'Too many short roles'],
      jobSearchStatus: 'actively_looking',
      keySkills: ['TypeScript', 'React', 'Node.js', 'AWS'],
      targetRole: 'Engineering Manager',
      ...overrides.structuredProfile,
    },
    locale: overrides.locale ?? ('es' as SupportedLocale),
  };
}

interface MockJobContextOptions {
  company?: string;
  jobRole?: string;
  jobDescription?: string;
  locale?: SupportedLocale;
}

export function createMockJobContext(overrides: MockJobContextOptions = {}) {
  return {
    company: overrides.company ?? 'Google',
    jobRole: overrides.jobRole ?? 'Senior Software Engineer',
    jobDescription:
      overrides.jobDescription ?? 'We are looking for a senior engineer to lead our cloud infrastructure team.',
    locale: overrides.locale ?? ('es' as SupportedLocale),
  };
}
