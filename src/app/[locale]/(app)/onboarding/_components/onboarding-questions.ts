import type { InterviewQuestion } from '@/lib/ai/prompts/mock-interview/types';
import { getOnboardingOpeningQuestion } from '@/lib/ai/prompts/onboarding-prompts';

interface QuickOption {
  value: string;
  labelKey: string;
  group?: string;
}

export interface QuickQuestion {
  id: string;
  questionKey: string;
  options: QuickOption[];
  grouped?: boolean;
}

export const QUICK_QUESTIONS: QuickQuestion[] = [
  {
    id: 'sector',
    questionKey: 'quickMode.sector.question',
    options: [
      { value: 'Tech', labelKey: 'quickMode.sector.options.tech' },
      { value: 'Finanzas', labelKey: 'quickMode.sector.options.finance' },
      { value: 'Consultoría', labelKey: 'quickMode.sector.options.consulting' },
      { value: 'Salud', labelKey: 'quickMode.sector.options.health' },
      { value: 'Educación', labelKey: 'quickMode.sector.options.education' },
      { value: 'Otro', labelKey: 'quickMode.sector.options.other' },
    ],
  },
  {
    id: 'experience',
    questionKey: 'quickMode.experience.question',
    options: [
      { value: '<2 años', labelKey: 'quickMode.experience.options.lt2' },
      { value: '2-5 años', labelKey: 'quickMode.experience.options.2to5' },
      { value: '5-10 años', labelKey: 'quickMode.experience.options.5to10' },
      { value: '10+ años', labelKey: 'quickMode.experience.options.gt10' },
    ],
  },
  {
    id: 'level',
    questionKey: 'quickMode.level.question',
    options: [
      { value: 'Junior', labelKey: 'quickMode.level.options.junior' },
      { value: 'Mid', labelKey: 'quickMode.level.options.mid' },
      { value: 'Senior', labelKey: 'quickMode.level.options.senior' },
      { value: 'Lead/Manager+', labelKey: 'quickMode.level.options.lead' },
    ],
  },
  {
    id: 'role',
    questionKey: 'quickMode.role.question',
    grouped: true,
    options: [
      { value: 'Software Engineer', labelKey: 'quickMode.role.options.swe', group: 'engineering' },
      { value: 'Frontend', labelKey: 'quickMode.role.options.frontend', group: 'engineering' },
      { value: 'Backend', labelKey: 'quickMode.role.options.backend', group: 'engineering' },
      { value: 'Fullstack', labelKey: 'quickMode.role.options.fullstack', group: 'engineering' },
      { value: 'DevOps / SRE', labelKey: 'quickMode.role.options.devops', group: 'engineering' },
      { value: 'Mobile', labelKey: 'quickMode.role.options.mobile', group: 'engineering' },
      { value: 'Data Scientist', labelKey: 'quickMode.role.options.ds', group: 'data' },
      { value: 'Data Engineer', labelKey: 'quickMode.role.options.de', group: 'data' },
      { value: 'Data Analyst', labelKey: 'quickMode.role.options.da', group: 'data' },
      { value: 'ML Engineer', labelKey: 'quickMode.role.options.mle', group: 'data' },
      { value: 'Product Manager', labelKey: 'quickMode.role.options.pm', group: 'product' },
      { value: 'Product Owner', labelKey: 'quickMode.role.options.po', group: 'product' },
      { value: 'UX Designer', labelKey: 'quickMode.role.options.ux', group: 'design' },
      { value: 'UI Designer', labelKey: 'quickMode.role.options.ui', group: 'design' },
      { value: 'UX Researcher', labelKey: 'quickMode.role.options.uxr', group: 'design' },
      { value: 'Marketing', labelKey: 'quickMode.role.options.marketing', group: 'business' },
      { value: 'Sales', labelKey: 'quickMode.role.options.sales', group: 'business' },
      { value: 'Finance', labelKey: 'quickMode.role.options.finance', group: 'business' },
      { value: 'People / HR', labelKey: 'quickMode.role.options.people', group: 'ops' },
      { value: 'Operations', labelKey: 'quickMode.role.options.operations', group: 'ops' },
      { value: 'Legal', labelKey: 'quickMode.role.options.legal', group: 'ops' },
    ],
  },
  {
    id: 'goal',
    questionKey: 'quickMode.goal.question',
    options: [
      { value: 'Cambiar de empresa', labelKey: 'quickMode.goal.options.switch_company' },
      { value: 'Ascender', labelKey: 'quickMode.goal.options.get_promoted' },
      { value: 'Cambiar de sector', labelKey: 'quickMode.goal.options.switch_sector' },
      { value: 'Primer empleo', labelKey: 'quickMode.goal.options.first_job' },
    ],
  },
];

export interface AspirationQuestion {
  id: string;
  questionKey: string;
  options: QuickOption[];
  includeRoles?: boolean;
}

export const ASPIRATION_QUESTIONS: AspirationQuestion[] = [
  {
    id: 'trackPreference',
    questionKey: 'aspirations.track.question',
    options: [
      { value: 'ic', labelKey: 'aspirations.track.options.ic' },
      { value: 'manager', labelKey: 'aspirations.track.options.manager' },
      { value: 'mixed', labelKey: 'aspirations.track.options.mixed' },
      { value: 'unsure', labelKey: 'aspirations.track.options.unsure' },
    ],
  },
  {
    id: 'targetRole',
    questionKey: 'aspirations.targetRole.question',
    includeRoles: true,
    options: [],
  },
  {
    id: 'targetSeniority',
    questionKey: 'aspirations.targetSeniority.question',
    options: [
      { value: 'senior', labelKey: 'aspirations.targetSeniority.options.senior' },
      { value: 'staff', labelKey: 'aspirations.targetSeniority.options.staff' },
      { value: 'manager', labelKey: 'aspirations.targetSeniority.options.manager' },
      { value: 'director_plus', labelKey: 'aspirations.targetSeniority.options.director_plus' },
    ],
  },
];

export const ROLE_GROUP_KEYS = ['engineering', 'data', 'product', 'design', 'business', 'ops'] as const;

const openingQuestions = new Map<string, InterviewQuestion>();

/** The opening interview question in the UI language; one stable object per locale. */
export function getOpeningQuestion(locale: string): InterviewQuestion {
  let question = openingQuestions.get(locale);
  if (!question) {
    question = {
      id: 'onboarding-0',
      question: getOnboardingOpeningQuestion(locale),
      category: '',
      suggestedTime: '2-3 min',
    };
    openingQuestions.set(locale, question);
  }
  return question;
}

/** Enumerated answers shown on the completion screen, keyed by question id -> field label key. */
const SUMMARY_FIELD_KEYS: Record<string, string> = {
  sector: 'profile.fields.sector',
  experience: 'profile.fields.yearsOfExperience',
  level: 'profile.fields.seniorityLevel',
  role: 'profile.fields.targetRole',
  goal: 'profile.fields.primaryObjective',
  trackPreference: 'profile.fields.trackPreference',
  targetRole: 'profile.fields.aspirationTargetRole',
  targetSeniority: 'profile.fields.targetSeniority',
};

export interface ProfileSummaryItem {
  id: string;
  fieldKey: string;
  labelKey: string;
}

function findOptionLabelKey(questionId: string, value: string): string | null {
  if (questionId === 'targetRole') {
    if (value === 'same') return 'aspirations.targetRole.sameRole';
    const roleOptions = QUICK_QUESTIONS.find((q) => q.id === 'role')?.options ?? [];
    return roleOptions.find((o) => o.value === value)?.labelKey ?? null;
  }
  const question =
    QUICK_QUESTIONS.find((q) => q.id === questionId) ?? ASPIRATION_QUESTIONS.find((q) => q.id === questionId);
  return question?.options.find((o) => o.value === value)?.labelKey ?? null;
}

/**
 * Build the profile summary chips from the collected answers. Only values that
 * resolve to an enumerated option label are returned, so free-text (interview
 * responses, unknown values) can never reach the screen through this path.
 */
export function getProfileSummaryItems(
  quickModeAnswers: Record<string, string>,
  aspirationAnswers: Record<string, string>,
): ProfileSummaryItem[] {
  const answers = { ...quickModeAnswers, ...aspirationAnswers };
  const items: ProfileSummaryItem[] = [];
  for (const [id, fieldKey] of Object.entries(SUMMARY_FIELD_KEYS)) {
    const value = answers[id];
    if (!value) continue;
    const labelKey = findOptionLabelKey(id, value);
    if (labelKey) items.push({ id, fieldKey, labelKey });
  }
  return items;
}
