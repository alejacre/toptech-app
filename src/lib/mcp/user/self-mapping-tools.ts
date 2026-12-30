import { z } from 'zod';
import { publicOrigin } from '@/lib/oauth/origin';
import { LOCALES } from '@/i18n/locales';
import type { McpServer, CallToolResult } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import { jsonResult, errorResult, runTool } from '../tool-helpers';
import { billedJobFinalizer, savedResultIdOf, type CompleteJob } from './job-finalizers';
import { buildSelfMappingJobParams, type AiJobParams } from '@/lib/ai/client';
import { loadLatestCvText } from '@/lib/resume/latest-cv-text';
import { buildProfileContextBlock } from '@/lib/ai/utils/profile-context';
import { linkedInPeopleSearchUrl, salaryRadarPath } from '@/lib/self-mapping/links';
import { discardsOnMap, keptTitles } from '@/lib/self-mapping/normalize';
import { discardedRoleSchema, selfMappingPreferencesSchema } from '@/lib/validations/self-mapping';
import { api } from '../../../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import type { Id } from '../../../../convex/_generated/dataModel';
import type { AiJobPersistContext } from '../../../../convex/lib/aiJobPersistContext';

/**
 * Self Mapping over the user MCP, for doing it from Claude on camera. The two
 * AI tools enqueue the same jobs as the web routes: `run_self_mapping` spends
 * one `selfMapping` use when the map is saved, `refine_self_mapping` recomputes
 * the latest map without the discarded roles for free, capped per map in
 * Convex. "Who to contact" is always a job title plus a LinkedIn people search
 * the user runs; the tools never return a person.
 */

export const selfMappingMcpContextSchema = z.discriminatedUnion('feature', [
  z.object({ version: z.literal(1), feature: z.literal('selfMapping') }),
  z.object({ version: z.literal(1), feature: z.literal('selfMappingRefine') }),
]);
type SelfMappingMcpContext = z.infer<typeof selfMappingMcpContextSchema>;

/** completeJob saved (or, for a recompute, patched) the map from the job's result. */
const finishSelfMap: CompleteJob<SelfMappingMcpContext> = async (job, _context, _result, { client }) => {
  const resultId = savedResultIdOf(job);
  const map = resultId ? await client.query(api.selfMaps.getLatest, {}) : null;
  if (!resultId || !map) return errorResult('AI job completed without a saved self map.');
  return { resultId, response: { id: resultId, map: presentSelfMap(map), nextTool: 'save_target_role' } };
};

export const selfMappingFinalizers = [
  billedJobFinalizer<SelfMappingMcpContext>({
    jobType: 'selfMapping',
    startedBy: ['run_self_mapping'],
    contextSchema: selfMappingMcpContextSchema,
    complete: finishSelfMap,
  }),
  // Free in Convex (capped per map); its funnel events count under selfMapping, its feature.
  billedJobFinalizer<SelfMappingMcpContext>({
    jobType: 'selfMappingRefine',
    startedBy: ['refine_self_mapping'],
    contextSchema: selfMappingMcpContextSchema,
    complete: finishSelfMap,
  }),
];

export interface SelfMappingToolDeps {
  userClient: () => ConvexHttpClient;
  enqueue: (
    client: ConvexHttpClient,
    jobType: SelfMappingMcpContext['feature'],
    params: AiJobParams,
    context: SelfMappingMcpContext,
    persistContext: AiJobPersistContext,
  ) => Promise<CallToolResult>;
}

type SelfMap = NonNullable<FunctionReturnType<typeof api.selfMaps.getLatest>>;

const locale = z.enum(LOCALES).default('es');

/** The stored map plus the links the app shows: people searches by title and Salary Radar prefilled. */
function presentSelfMap(map: SelfMap) {
  return {
    ...map,
    roles: map.roles.map((role) => {
      const company = role.companies[0]?.name;
      return {
        ...role,
        contacts: role.contactTitles.map((title) => ({
          title,
          ...(company && { company }),
          linkedInSearchUrl: linkedInPeopleSearchUrl(title, company),
        })),
        salaryRadarUrl: `${publicOrigin()}${salaryRadarPath(map.locale, role.title)}`,
      };
    }),
  };
}

async function loadInputs(client: ConvexHttpClient, inputLocale: 'es' | 'en' | 'fr' | 'it') {
  const [profile, cv] = await Promise.all([client.query(api.onboarding.getMyProfile, {}), loadLatestCvText(client)]);
  const profileContext = profile
    ? buildProfileContextBlock({
        summary: profile.summary,
        structuredProfile: profile.structuredProfile,
        locale: inputLocale,
      })
    : '';
  return { cv, profileContext: profileContext || undefined };
}

const NO_CV = 'No CV found. Create a CV in Mi CV (extract_resume_document) or run CV Roast first.';
const NO_MAP = 'No self map yet. Run run_self_mapping first.';

export function registerSelfMappingTools(server: McpServer, deps: SelfMappingToolDeps): void {
  server.registerTool(
    'run_self_mapping',
    {
      title: 'Self Mapping: roles to target',
      description:
        'Recommend 12-15 roles the user can target from their saved CV (Mi CV or CV Roast) and their preferences: fit %, transferable skills in market wording, ATS keywords, a rough salary range, companies and job titles to contact. Ask first what they want, what they never want again, work mode and target salary. Returns a jobId; poll get_ai_job_result. Next: refine_self_mapping to discard roles, save_target_role for the chosen ones. Counts one `selfMapping` use.',
      inputSchema: { ...selfMappingPreferencesSchema.shape, locale },
    },
    (input) =>
      runTool(async () => {
        const client = deps.userClient();
        const { locale: inputLocale, ...rest } = input;
        const preferences = selfMappingPreferencesSchema.parse(rest);
        const { cv, profileContext } = await loadInputs(client, inputLocale);
        if (!cv) return errorResult(NO_CV);
        const params = buildSelfMappingJobParams({
          locale: inputLocale,
          cv,
          preferences,
          discarded: [],
          profileContext,
        });
        return deps.enqueue(
          client,
          'selfMapping',
          params,
          { version: 1, feature: 'selfMapping' },
          { feature: 'selfMapping', preferences, locale: inputLocale },
        );
      }),
  );

  server.registerTool(
    'refine_self_mapping',
    {
      title: 'Self Mapping: discard roles and recompute',
      description:
        'Discard roles from the latest self map, each with the reason, and recompute it: the discarded roles and anything equivalent never come back, and the reasons steer the new list. Free, up to 5 recomputes per map. Returns a jobId; poll get_ai_job_result.',
      inputSchema: { discarded: z.array(discardedRoleSchema).min(1).max(10), locale },
    },
    ({ discarded: submitted, locale: inputLocale }) =>
      runTool(async () => {
        const client = deps.userClient();
        const map = await client.query(api.selfMaps.getLatest, {});
        if (!map) return errorResult(NO_MAP);
        if (map.refinementsLeft <= 0)
          return errorResult('No recomputes left for this map. Run run_self_mapping again.');
        const discarded = discardsOnMap(map.roles, submitted);
        if (discarded.length === 0)
          return errorResult(
            'None of the discarded roles is on the latest map. Use the exact titles from get_my_self_mapping.',
          );
        const { cv, profileContext } = await loadInputs(client, inputLocale);
        if (!cv) return errorResult(NO_CV);
        const params = buildSelfMappingJobParams({
          locale: inputLocale,
          cv,
          preferences: map.preferences,
          discarded: [...map.discarded, ...discarded],
          keep: keptTitles(map.roles, discarded),
          newRoles: discarded.length,
          profileContext,
        });
        return deps.enqueue(
          client,
          'selfMappingRefine',
          params,
          { version: 1, feature: 'selfMappingRefine' },
          { feature: 'selfMappingRefine', selfMapId: map._id, discarded },
        );
      }),
  );

  server.registerTool(
    'get_my_self_mapping',
    {
      title: 'Get my self map',
      description:
        'The latest self map: roles with fit, skills, keywords, salary range, companies, contacts as LinkedIn people searches by job title, and a Salary Radar link per role.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () => {
        const map = await deps.userClient().query(api.selfMaps.getLatest, {});
        return map ? jsonResult(presentSelfMap(map)) : errorResult(NO_MAP);
      }),
  );

  server.registerTool(
    'list_target_roles',
    {
      title: 'List my target roles',
      description: 'The roles the user saved as targets (at most 5). Job searches and the CV headline should use them.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => jsonResult(await deps.userClient().query(api.selfMaps.listTargetRoles, {}))),
  );

  server.registerTool(
    'save_target_role',
    {
      title: 'Save a target role',
      description:
        'Save a role as one of the user’s targets (at most 5; saving the same title twice is a no-op). A title from the latest self map keeps its keywords and fit. Free.',
      inputSchema: { title: z.string().trim().min(1).max(120) },
    },
    ({ title }) =>
      runTool(async () => {
        const client = deps.userClient();
        const map = await client.query(api.selfMaps.getLatest, {});
        const id = await client.mutation(api.selfMaps.saveTargetRole, { title, ...(map && { selfMapId: map._id }) });
        return jsonResult({ id, title });
      }),
  );

  server.registerTool(
    'remove_target_role',
    {
      title: 'Remove a target role',
      description: 'Remove one of the user’s target roles by the id list_target_roles returns.',
      inputSchema: { id: z.string().min(1) },
    },
    ({ id }) =>
      runTool(async () => {
        await deps.userClient().mutation(api.selfMaps.removeTargetRole, { id: id as Id<'targetRoles'> });
        return jsonResult({ removed: id });
      }),
  );

  server.registerTool(
    'add_self_mapping_contact',
    {
      title: 'Add a Self Mapping contact to the tracker',
      description:
        'Save a person the user found through a Self Mapping people search as a networking contact in the tracker. Only after the user names the person: never invent or look up people. roleTitle, company and contactTitle must come from the latest self map (contactTitle may also be the role itself, for a possible referral). Free.',
      inputSchema: {
        name: z.string().trim().min(1).max(120),
        roleTitle: z.string().trim().min(1).max(120),
        company: z.string().trim().min(1).max(120),
        contactTitle: z.string().trim().min(1).max(160),
        linkedinUrl: z.string().url().max(2048).optional(),
      },
    },
    (input) =>
      runTool(async () => {
        const client = deps.userClient();
        const map = await client.query(api.selfMaps.getLatest, {});
        if (!map) return errorResult(NO_MAP);
        const id = await client.mutation(api.selfMaps.addContact, { selfMapId: map._id, ...input });
        return jsonResult({ id, name: input.name, nextTool: 'list_my_networking_contacts' });
      }),
  );
}
