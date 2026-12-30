import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { ProfileSource } from '@/lib/api/profile-utils';
import { selectMaterialExcerpts } from '@/lib/resume/material-excerpts';
import { RESUME_MATERIAL_LIMITS } from '../../../convex/lib/resumeDocumentValidators';
import type { JobContext, RoastDataForResume } from '@/lib/ai/prompts/resume-builder-prompts';

interface RoastDoc {
  cvContent: string;
  analysis: {
    sections: RoastDataForResume['sections'];
    quickWins: RoastDataForResume['quickWins'];
    hardTruths: RoastDataForResume['hardTruths'];
    atsScore: RoastDataForResume['atsScore'];
    overallScore: number;
  };
  targetRole?: string;
}

/**
 * Build the RoastDataForResume shape from a roast document.
 */
export function buildRoastData(roast: RoastDoc): RoastDataForResume {
  return {
    sections: roast.analysis.sections,
    quickWins: roast.analysis.quickWins,
    hardTruths: roast.analysis.hardTruths,
    atsScore: roast.analysis.atsScore,
    overallScore: roast.analysis.overallScore,
    targetRole: roast.targetRole,
  };
}

/**
 * Fetch job context from a job application ID.
 * Returns undefined if no ID provided or job not found.
 */
export async function fetchJobContext(
  auth: ProfileSource,
  jobApplicationId: string | undefined,
): Promise<JobContext | undefined> {
  if (!jobApplicationId) return undefined;

  const job = await auth.convex.query(api.jobApplications.getById, {
    id: jobApplicationId as Id<'jobApplications'>,
  });

  if (!job) return undefined;

  return {
    company: job.company,
    role: job.role,
    ...(job.jobDescription && { jobDescription: job.jobDescription }),
  };
}

/**
 * The excerpts of the caller's "Mi material" relevant to one field, read
 * through the owner-scoped query. Empty when they have none.
 */
export async function fetchMaterialExcerpts(
  auth: ProfileSource,
  doc: { targetRole?: string; experiences: Array<{ role: string; company: string }> },
  target: string,
  currentText: string,
): Promise<Array<{ title: string; text: string }>> {
  const materials = await auth.convex.query(api.resumeMaterials.textsForAssist, {});
  if (materials.length === 0) return [];
  const experience = /^experiences\.(\d+)/.exec(target);
  const role = experience ? doc.experiences[Number(experience[1])] : undefined;
  const query = [currentText, role?.role, role?.company, doc.targetRole].filter(Boolean).join(' ');
  return selectMaterialExcerpts(materials, query, RESUME_MATERIAL_LIMITS.promptChars);
}
