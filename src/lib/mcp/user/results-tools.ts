import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import { errorResult, jsonResult, runDestructive, runTool } from '../tool-helpers';
import { invitationExpiresAt } from '../../../../convex/lib/organizationInvitations';
import { isPendingStudentInvitation, organizationStatus } from '../../../../convex/lib/organizationRules';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

/**
 * Saved results and school invitations over the user MCP, each through the
 * Convex function the web calls, so auth, ownership and consent rules apply
 * unchanged. All free.
 *
 * - `list_my_organization_invitations` / `accept_organization_invitation`:
 *   the student invitations card on /job-search
 *   (`organizationMemberships.listPendingInvitations` / `acceptInvitation`).
 *   The web has no decline, so neither has the MCP; an unanswered invitation
 *   expires. Accepting is a consent decision (ADR 0005), so the
 *   tool is `destructiveHint`, audited and needs `userConfirmed`.
 * - `link_result_to_job_application`: the "¿Es para <empresa>?" prompt
 *   (`jobSearch.linkToolRun`, which checks both rows belong to the caller).
 * - `get_cv_roast`, `get_salary_analysis`, `get_linkedin_review`,
 *   `get_cover_letter`: one saved result in full, the owner-scoped `getById`
 *   of each feature, as the detail pages read it.
 */

export interface ResultsToolDeps {
  userClient: () => ConvexHttpClient;
}

/** The web's data notice ("Qué compartes al aceptar"), for the user to read before accepting. */
const WHAT_ACCEPTING_SHARES = [
  'Accepting activates your membership in the organization and your pending enrollments in its cohorts.',
  'Organization admins see your progress without your consent: activation and last activity dates, counts of CV and LinkedIn reviews, applications and preparation, and your next step.',
  'Coordinators only see that progress if you allow it in your profile (grant_organization_progress_sharing); you can revoke it at any time.',
  'Your CV text, profile answers, salaries and market context, interview answers, cover letters, generated resumes, job descriptions, application notes and AI results are never shared.',
] as const;

const INVITATION_NOT_FOUND =
  'Invitation not found. Use list_my_organization_invitations to see your pending invitations.';

/** The student invitations the /job-search card lists, without emails or internal ids. */
async function studentInvitations(client: ConvexHttpClient) {
  const rows = (await client.query(api.organizationMemberships.listPendingInvitations, {})).filter(
    isPendingStudentInvitation,
  );
  const now = Date.now();
  return rows.map(({ membership, organization }) => {
    const expiresAt = invitationExpiresAt(membership);
    const archived = organizationStatus(organization) === 'archived';
    const expired = expiresAt <= now;
    return {
      membershipId: membership._id,
      organization: organization.name,
      expiresAt: new Date(expiresAt).toISOString(),
      expired,
      archived,
      canAccept: !expired && !archived,
    };
  });
}

/** Internal fields of a saved result the reader never needs. */
const HIDDEN_RESULT_FIELDS = ['_creationTime', 'userId', 'email', 'aiJobId', 'cvFileId'] as const;

const id = z.string().min(1).max(64);

const SAVED_RESULTS = [
  {
    name: 'get_cv_roast',
    title: 'Get one of my CV roasts',
    what: 'CV roast (list_my_cv_roasts) in full: the analysis, the CV text it read, brutality level and target',
    ref: api.cvRoasts.getById,
    notFound: 'CV roast not found. Use list_my_cv_roasts to see yours.',
  },
  {
    name: 'get_salary_analysis',
    title: 'Get one of my salary analyses',
    what: 'salary analysis (list_my_salary_analyses) in full: the form it was run with, ranges, the figure to ask for and the negotiation scripts',
    ref: api.salaryAnalyses.getById,
    notFound: 'Salary analysis not found. Use list_my_salary_analyses to see yours.',
  },
  {
    name: 'get_linkedin_review',
    title: 'Get one of my LinkedIn reviews',
    what: 'LinkedIn review (list_my_linkedin_reviews) in full: scores, section feedback, keywords, headline suggestions and quick wins',
    ref: api.linkedinReviews.getById,
    notFound: 'LinkedIn review not found. Use list_my_linkedin_reviews to see yours.',
  },
  {
    name: 'get_cover_letter',
    title: 'Get one of my cover letters',
    what: 'cover letter (list_my_cover_letters) in full: the letter, key matches and suggestions',
    ref: api.coverLetters.getById,
    notFound: 'Cover letter not found. Use list_my_cover_letters to see yours.',
  },
] as const;

export function registerResultsTools(server: McpServer, { userClient }: ResultsToolDeps): void {
  server.registerTool(
    'list_my_organization_invitations',
    {
      title: 'My pending organization invitations',
      description:
        'Free, read-only. The schools or programs that invited the user as a student and are waiting for an answer: organization, expiry and whether it can still be accepted, plus what accepting shares. Next: accept_organization_invitation, only after the user read that and said yes.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () =>
        jsonResult({ invitations: await studentInvitations(userClient()), whatAcceptingShares: WHAT_ACCEPTING_SHARES }),
      ),
  );

  server.registerTool(
    'accept_organization_invitation',
    {
      title: 'Accept an organization invitation',
      description:
        'Free. Joins the organization (school, program) that invited the user as a student (membershipId from list_my_organization_invitations) and activates their pending cohort enrollments. Its admins then see aggregated progress; coordinators only with a separate consent. Tell the user whatAcceptingShares first and only call it with userConfirmed after they said yes to this organization. There is no decline: an unanswered invitation expires.',
      inputSchema: { membershipId: id, userConfirmed: z.literal(true) },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    ({ membershipId }) =>
      runDestructive('accept_organization_invitation', { membershipId }, async () => {
        const client = userClient();
        const invitation = (await studentInvitations(client)).find((row) => row.membershipId === membershipId);
        if (!invitation) return errorResult(INVITATION_NOT_FOUND);
        if (!invitation.canAccept) {
          return errorResult(invitation.archived ? 'Organization is archived.' : 'Invitation expired.');
        }
        await client.mutation(api.organizationMemberships.acceptInvitation, {
          membershipId: membershipId as Id<'organizationMemberships'>,
        });
        return jsonResult({ membershipId, organization: invitation.organization, accepted: true });
      }),
  );

  server.registerTool(
    'link_result_to_job_application',
    {
      title: 'Attach a finished result to an application',
      description:
        'Free. Attaches a CV roast, salary analysis, cover letter or mock interview the user already has to one of their tracked applications (list_my_job_applications), so its prep plan counts it; the app asks "¿Es para <empresa>?" after a run. A result already attached to another application is not moved.',
      inputSchema: {
        feature: z.enum(['cvRoast', 'salary', 'coverLetter', 'mockInterview']),
        resultId: id.describe('The result id (list_my_cv_roasts, list_my_salary_analyses, …).'),
        jobApplicationId: id.describe('One of your tracked applications (list_my_job_applications).'),
      },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    ({ feature, resultId, jobApplicationId }) =>
      runTool(async () => {
        await userClient().mutation(api.jobSearch.linkToolRun, {
          feature,
          resultId,
          jobApplicationId: jobApplicationId as Id<'jobApplications'>,
        });
        return jsonResult({ feature, resultId, jobApplicationId, linked: true });
      }),
  );

  for (const result of SAVED_RESULTS) {
    server.registerTool(
      result.name,
      {
        title: result.title,
        description: `One of your ${result.what}. Read-only, free.`,
        inputSchema: { id },
        annotations: { readOnlyHint: true },
      },
      (input) =>
        runTool(async () => {
          // getById is owner-scoped: another user's result reads as not found.
          const row = await userClient().query(result.ref, { id: input.id as never });
          if (!row) return errorResult(result.notFound);
          const { _id, ...rest } = row as Record<string, unknown> & { _id: string };
          for (const field of HIDDEN_RESULT_FIELDS) delete rest[field];
          return jsonResult({ id: _id, ...rest });
        }),
    );
  }
}
