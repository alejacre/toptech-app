/**
 * A job posting as the extract-job tool returns it, and how it becomes the
 * fields of a new application. The tool's schema lives in `src/lib/ai/client.ts`
 * (`extract_job_data`); every field may be null or missing.
 */

type SalaryPeriod = 'annual' | 'monthly' | 'daily' | 'hourly';

export interface ExtractedJob {
  company?: string;
  role?: string;
  location?: string;
  workMode?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: SalaryPeriod;
  summary?: string;
  responsibilities?: string;
  requirements?: string;
  niceToHave?: string;
}

const SALARY_PERIODS: readonly SalaryPeriod[] = ['annual', 'monthly', 'daily', 'hourly'];
const TEXT_FIELDS = [
  'company',
  'role',
  'location',
  'workMode',
  'salaryCurrency',
  'summary',
  'responsibilities',
  'requirements',
  'niceToHave',
] as const;

/** The typed posting in an extract-job result; anything absent, blank or of the wrong type is dropped. */
export function parseExtractedJob(data: unknown): ExtractedJob {
  if (typeof data !== 'object' || data === null) return {};
  const raw = data as Record<string, unknown>;
  const job: ExtractedJob = {};
  for (const field of TEXT_FIELDS) {
    const value = raw[field];
    if (typeof value === 'string' && value.trim()) job[field] = value;
  }
  for (const field of ['salaryMin', 'salaryMax'] as const) {
    const value = raw[field];
    if (typeof value === 'number' && Number.isFinite(value)) job[field] = value;
  }
  const period = raw.salaryPeriod;
  if (typeof period === 'string' && (SALARY_PERIODS as readonly string[]).includes(period)) {
    job.salaryPeriod = period as SalaryPeriod;
  }
  return job;
}

/**
 * The salary form fields are annual. Extraction keeps the posting's own pay
 * period instead of converting it, so only an annual (or unstated) range fills
 * them; any other period is kept as text in the description instead.
 */
function annualSalary(job: ExtractedJob): { salaryMin?: number; salaryMax?: number } {
  if (job.salaryPeriod !== undefined && job.salaryPeriod !== 'annual') return {};
  return {
    ...(job.salaryMin !== undefined && { salaryMin: job.salaryMin }),
    ...(job.salaryMax !== undefined && { salaryMax: job.salaryMax }),
  };
}

const PERIOD_LABELS: Record<SalaryPeriod, string> = {
  annual: 'año',
  monthly: 'mes',
  daily: 'día',
  hourly: 'hora',
};

/**
 * Headings of the stored description, in order. The application detail splits
 * a description back into these sections, so they are part of the stored text
 * (rows saved by older builds use the same Spanish labels).
 */
const JOB_DESCRIPTION_SECTIONS = ['Descripción', 'Responsabilidades', 'Requisitos', 'Se valorará', 'Salario'];

function salaryLine(job: ExtractedJob): string | undefined {
  const amounts = [job.salaryMin, job.salaryMax].filter((value): value is number => value !== undefined);
  if (amounts.length === 0) return undefined;
  const range = [...new Set(amounts)].map((value) => value.toLocaleString('es-ES')).join(' - ');
  const currency = job.salaryCurrency ? ` ${job.salaryCurrency}` : '';
  const period = job.salaryPeriod ? ` / ${PERIOD_LABELS[job.salaryPeriod]}` : '';
  return `${range}${currency}${period}`;
}

function jobDescription(job: ExtractedJob): string | undefined {
  const values = [job.summary, job.responsibilities, job.requirements, job.niceToHave, salaryLine(job)];
  const sections = JOB_DESCRIPTION_SECTIONS.flatMap((label, i) => (values[i] ? [`${label}\n${values[i]}`] : []));
  return sections.length > 0 ? sections.join('\n\n') : undefined;
}

/** What a posting fills in a new application; a field the posting does not state is absent. */
export interface PostingApplicationFields {
  company?: string;
  role?: string;
  location?: string;
  workMode?: string;
  jobDescription?: string;
  salaryMin?: number;
  salaryMax?: number;
}

export function applicationFieldsFromPosting(job: ExtractedJob): PostingApplicationFields {
  const fields: PostingApplicationFields = {
    company: job.company,
    role: job.role,
    location: job.location,
    workMode: job.workMode,
    jobDescription: jobDescription(job),
    ...annualSalary(job),
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as PostingApplicationFields;
}

/**
 * The sections of a description saved from a posting, or null for a
 * description the user wrote (no recognised heading).
 */
export function jobDescriptionSections(text: string): { label: string; content: string }[] | null {
  const sections = text.split('\n\n').flatMap((chunk) => {
    const nl = chunk.indexOf('\n');
    if (nl === -1) return [];
    const label = chunk.slice(0, nl);
    return JOB_DESCRIPTION_SECTIONS.includes(label) ? [{ label, content: chunk.slice(nl + 1) }] : [];
  });
  return sections.length > 0 ? sections : null;
}
