/**
 * Contract between what a signed-in user can do in the web app and the `user`
 * MCP tools, the user-side twin of admin-parity.ts.
 *
 * One row per capability of each user-facing app route (`src/app/[locale]/(app)/**`)
 * and each API route a signed-in user triggers (`src/app/api/**`). A row is
 * either covered by tools, excluded on purpose (with the reason and, when the
 * web keeps it, the tool that links there), or a known gap: something the web
 * does that no tool does yet. tests/unit/lib/mcp/user-parity.test.ts fails when
 * a route has no row, a row names a tool that does not exist, or a tool is in
 * no row; it also pins the gap list, so closing or opening one is deliberate.
 */
type UserParityCoverage = { tools: readonly string[] } | { excluded: string; linkedBy?: string } | { gap: string };

export type UserUiParityEntry = { route: string; capability: string } & UserParityCoverage;

const VOICE = 'Live voice call in the browser (microphone, realtime audio); run_mock_interview returns the link to it.';
const FILE_UPLOAD = 'Browser file upload; MCP clients send the text they already read from the file.';
const PDF = 'PDF rendering of a result for download; the tools return the result itself.';

export const USER_UI_PARITY: readonly UserUiParityEntry[] = [
  // ─── app routes ───────────────────────────────────────────────────────
  { route: '/dashboard', capability: 'Old home', excluded: 'Redirects to /job-search.' },
  { route: '/roadmap', capability: 'Old roadmap', excluded: 'Redirects to /job-search.' },

  { route: '/job-search', capability: 'Read the home and next action', tools: ['get_my_job_search_home'] },
  { route: '/job-search', capability: 'Mark the next action done', tools: ['dismiss_next_action'] },
  {
    route: '/job-search',
    capability: 'Weekly plan on the home',
    tools: ['set_weekly_goals', 'log_weekly_goal', 'record_weekly_plan_progress'],
  },
  { route: '/job-search', capability: "Today's offers card", tools: ['list_daily_offers', 'decide_daily_offer'] },
  { route: '/job-search', capability: 'Career milestones', tools: ['get_my_milestones', 'update_my_milestone'] },
  {
    route: '/job-search',
    capability: 'Accept an organization invitation',
    tools: ['list_my_organization_invitations', 'accept_organization_invitation'],
  },
  { route: '/job-search', capability: 'Guided tour', excluded: 'Browser onboarding tour of the UI.' },
  { route: '/job-search/plan', capability: 'Read the weekly plan', tools: ['get_my_job_search_home'] },
  {
    route: '/job-search/plan',
    capability: 'Edit and log weekly goals',
    tools: ['set_weekly_goals', 'log_weekly_goal', 'record_weekly_plan_progress'],
  },
  { route: '/job-search/plan', capability: 'Reminder emails on/off', tools: ['set_job_search_reminders'] },
  {
    route: '/job-search/offers',
    capability: 'Read and decide daily offers',
    tools: ['list_daily_offers', 'decide_daily_offer'],
  },
  { route: '/job-search/offers', capability: 'Reminder emails on/off', tools: ['set_job_search_reminders'] },

  {
    route: '/applications',
    capability: 'List tracked applications and what is due',
    tools: ['list_my_job_applications', 'get_my_pending_today'],
  },
  {
    route: '/applications',
    capability: 'Add an application (also from a posting URL)',
    tools: ['add_job_application', 'extract_job_posting'],
  },
  {
    route: '/applications',
    capability: 'Edit, move or delete an application',
    tools: ['update_job_application', 'update_job_application_status', 'delete_job_application'],
  },
  { route: '/applications', capability: 'Interview dates', tools: ['set_interview_dates'] },
  { route: '/applications', capability: 'Job fit of an application', tools: ['run_job_fit', 'get_job_fit_gaps'] },
  { route: '/applications/[id]', capability: 'Prep plan of one application', tools: ['get_application_workspace'] },
  {
    route: '/applications/[id]',
    capability: 'Follow-up and status',
    tools: ['mark_job_application_followed_up', 'update_job_application_status'],
  },
  { route: '/applications/[id]', capability: 'Job fit', tools: ['run_job_fit', 'get_job_fit_gaps'] },

  { route: '/cv-roast', capability: 'Run a CV roast', tools: ['run_cv_roast'] },
  { route: '/cv-roast', capability: 'Past roasts', tools: ['list_my_cv_roasts'] },
  { route: '/cv-roast', capability: 'Upload the CV as a file', excluded: FILE_UPLOAD },
  {
    route: '/cv-roast',
    capability: 'Link a finished roast to an application',
    tools: ['link_result_to_job_application'],
  },
  { route: '/cv-roast/[id]', capability: 'Read a saved roast in full', tools: ['get_cv_roast'] },
  {
    route: '/cv-roast/[id]',
    capability: 'Turn the roast into a Mi CV',
    tools: ['extract_resume_document'],
  },

  { route: '/salary', capability: 'Run a salary analysis', tools: ['run_salary_analysis'] },
  { route: '/salary', capability: 'Past analyses', tools: ['list_my_salary_analyses'] },
  {
    route: '/salary',
    capability: 'Link a finished analysis to an application',
    tools: ['link_result_to_job_application'],
  },
  { route: '/salary/[id]', capability: 'Read a saved analysis in full', tools: ['get_salary_analysis'] },

  { route: '/brand-boost', capability: 'Run a LinkedIn review', tools: ['run_linkedin_review'] },
  { route: '/brand-boost', capability: 'Past reviews', tools: ['list_my_linkedin_reviews'] },
  { route: '/brand-boost', capability: 'Upload profile screenshots or PDF', excluded: FILE_UPLOAD },
  { route: '/brand-boost/[id]', capability: 'Read a saved review in full', tools: ['get_linkedin_review'] },

  { route: '/cover-letter', capability: 'Write a cover letter', tools: ['run_cover_letter'] },
  { route: '/cover-letter', capability: 'Past letters', tools: ['list_my_cover_letters'] },
  { route: '/cover-letter', capability: 'Read a saved letter in full', tools: ['get_cover_letter'] },
  {
    route: '/cover-letter',
    capability: 'Link a finished letter to an application',
    tools: ['link_result_to_job_application'],
  },

  { route: '/mock-interview', capability: 'Start a voice mock interview', tools: ['run_mock_interview'] },
  { route: '/mock-interview', capability: 'The voice call itself', excluded: VOICE, linkedBy: 'run_mock_interview' },
  { route: '/mock-interview', capability: 'Past interviews', tools: ['list_my_mock_interviews'] },
  { route: '/mock-interview/[id]', capability: 'Read one interview with feedback', tools: ['get_mock_interview'] },
  {
    route: '/mock-interview/[id]',
    capability: 'Link an interview to an application',
    tools: ['link_result_to_job_application'],
  },
  {
    route: '/mock-interview/session/[sessionId]',
    capability: 'Session report',
    tools: ['list_my_mock_interviews', 'get_mock_interview'],
  },

  {
    route: '/resume-builder',
    capability: 'List and create Mi CV documents',
    tools: ['list_my_resume_documents', 'create_resume_document', 'extract_resume_document'],
  },
  {
    route: '/resume-builder',
    capability: 'Import old resume builder results',
    tools: ['list_my_legacy_resumes', 'import_legacy_resume', 'run_resume_builder'],
  },
  {
    route: '/resume-builder',
    capability: 'Mi material',
    tools: ['list_my_resume_materials', 'add_resume_material', 'delete_resume_material'],
  },
  { route: '/resume-builder', capability: 'Read a CV from a PDF or scan', excluded: FILE_UPLOAD },
  { route: '/resume-builder/new', capability: 'Start an empty document', tools: ['create_resume_document'] },
  { route: '/resume-builder/[id]', capability: 'Read a document', tools: ['get_resume_document'] },
  {
    route: '/resume-builder/[id]',
    capability: 'Edit fields and sections',
    tools: ['set_resume_document_field', 'add_resume_item', 'update_resume_document'],
  },
  {
    route: '/resume-builder/[id]',
    capability: 'AI rewrites, questions first',
    tools: ['assist_resume_field', 'ask_resume_questions', 'answer_resume_questions'],
  },
  {
    route: '/resume-builder/[id]',
    capability: 'Tailor to a job',
    tools: ['duplicate_resume_document', 'get_job_fit_gaps'],
  },
  { route: '/resume-builder/[id]', capability: 'Document settings', tools: ['update_resume_document_settings'] },
  { route: '/resume-builder/[id]', capability: 'Download the ATS file', tools: ['export_resume_document'] },
  { route: '/resume-builder/[id]', capability: 'Delete the document', tools: ['delete_resume_document'] },
  {
    route: '/resume-builder/[id]',
    capability: 'Mi material',
    tools: ['list_my_resume_materials', 'add_resume_material', 'delete_resume_material'],
  },

  {
    route: '/self-mapping',
    capability: 'Build and refine the self map',
    tools: ['run_self_mapping', 'refine_self_mapping', 'get_my_self_mapping'],
  },
  {
    route: '/self-mapping',
    capability: 'Target roles',
    tools: ['list_target_roles', 'save_target_role', 'remove_target_role'],
  },
  { route: '/self-mapping', capability: 'Save a contact found there', tools: ['add_self_mapping_contact'] },

  {
    route: '/onboarding',
    capability: 'Onboarding interview and profile',
    tools: ['get_my_profile', 'start_onboarding_interview', 'generate_onboarding_profile'],
  },
  { route: '/onboarding', capability: 'Add the first job', tools: ['add_job_application', 'extract_job_posting'] },
  {
    route: '/onboarding',
    capability: 'Aspirations step',
    tools: ['update_my_profile_field', 'generate_onboarding_profile'],
  },
  { route: '/onboarding', capability: 'Answer by voice', excluded: 'Browser microphone transcription and TTS.' },
  {
    route: '/onboarding',
    capability: 'Resumable draft and skip',
    excluded: 'Browser wizard state; an assistant simply does not start the onboarding.',
  },

  {
    route: '/profile',
    capability: 'Profile hub',
    tools: ['get_my_profile', 'list_my_badges'],
  },
  { route: '/profile', capability: 'Profile photo', excluded: 'Image upload to Convex storage.' },
  { route: '/profile/personal', capability: 'Name, phone, salary', tools: ['get_my_profile', 'update_my_account'] },
  { route: '/profile/professional', capability: 'Career profile fields', tools: ['update_my_profile_field'] },
  { route: '/profile/progress', capability: 'Badges', tools: ['list_my_badges'] },
  {
    route: '/profile/progress',
    capability: 'Weekly plan and applications',
    tools: ['get_my_job_search_home', 'log_weekly_goal', 'set_weekly_goals', 'list_my_job_applications'],
  },
  { route: '/profile/plan', capability: 'Plan and usage', tools: ['get_my_entitlements'] },
  {
    route: '/profile/plan',
    capability: 'Buy, change or manage a plan',
    excluded: 'Stripe checkout and billing portal stay on the web.',
    linkedBy: 'get_account_links',
  },
  { route: '/profile/account', capability: 'Data export', tools: ['export_my_data'] },
  {
    route: '/profile/account',
    capability: 'Delete the account',
    excluded: 'Irreversible; stays on the web behind its confirmation.',
    linkedBy: 'get_account_links',
  },
  {
    route: '/profile/privacy',
    capability: 'Organization progress sharing',
    tools: [
      'get_my_organization_sharing',
      'grant_organization_progress_sharing',
      'revoke_organization_progress_sharing',
    ],
  },

  {
    route: '/tools',
    capability: 'List the tools',
    excluded: 'Navigation page that links each tool; MCP clients list the tools themselves.',
  },
  { route: '/resources', capability: 'List resources', tools: ['list_resources'] },
  { route: '/resources/[id]', capability: 'Read a resource', tools: ['list_resources'] },
  {
    route: '/resources/[id]',
    capability: 'Get the file by email',
    excluded: 'Email-gated download; list_resources links the page that sends it.',
    linkedBy: 'list_resources',
  },

  // ─── API routes a signed-in user triggers ─────────────────────────────
  { route: '/api/roast-cv', capability: 'CV roast job', tools: ['run_cv_roast'] },
  { route: '/api/salary-insights', capability: 'Salary analysis', tools: ['run_salary_analysis'] },
  { route: '/api/analyze-linkedin', capability: 'LinkedIn review', tools: ['run_linkedin_review'] },
  { route: '/api/generate-cover-letter', capability: 'Cover letter', tools: ['run_cover_letter'] },
  { route: '/api/job-fit', capability: 'Job fit', tools: ['run_job_fit'] },
  { route: '/api/extract-job', capability: 'Extract a posting', tools: ['extract_job_posting'] },
  { route: '/api/self-mapping', capability: 'Self map job', tools: ['run_self_mapping'] },
  { route: '/api/self-mapping/refine', capability: 'Refine the self map', tools: ['refine_self_mapping'] },
  { route: '/api/onboarding/follow-up', capability: 'Interview follow-ups', tools: ['start_onboarding_interview'] },
  { route: '/api/onboarding/profile', capability: 'Build the profile', tools: ['generate_onboarding_profile'] },
  { route: '/api/resume/extract', capability: 'Extract a CV into Mi CV', tools: ['extract_resume_document'] },
  {
    route: '/api/resume/assist',
    capability: 'Rewrite one field',
    tools: ['assist_resume_field', 'answer_resume_questions'],
  },
  { route: '/api/resume/questions', capability: 'Questions about one field', tools: ['ask_resume_questions'] },
  { route: '/api/feedback', capability: 'Send feedback', tools: ['submit_feedback'] },
  { route: '/api/account/export', capability: 'Data export', tools: ['export_my_data'] },
  {
    route: '/api/account/delete',
    capability: 'Delete the account',
    excluded: 'Irreversible; stays on the web.',
    linkedBy: 'get_account_links',
  },
  {
    route: '/api/billing/checkout',
    capability: 'Stripe checkout',
    excluded: 'Payment stays on the web.',
    linkedBy: 'get_account_links',
  },
  {
    route: '/api/billing/portal',
    capability: 'Stripe billing portal',
    excluded: 'Billing stays on the web.',
    linkedBy: 'get_account_links',
  },
  {
    route: '/api/billing/withdraw',
    capability: 'Withdraw from a purchase (desistimiento)',
    excluded: 'A legal notice with its own confirm step and email receipt; it stays on the web.',
    linkedBy: 'get_account_links',
  },
  {
    route: '/api/billing/verify-session',
    capability: 'Confirm a checkout',
    excluded: 'Return step of the web checkout.',
  },
  { route: '/api/pdf', capability: 'Download a result as PDF', excluded: PDF },
  {
    route: '/api/mock-interview/voice/session',
    capability: 'Voice session',
    excluded: VOICE,
    linkedBy: 'run_mock_interview',
  },
  {
    route: '/api/mock-interview/voice/coach',
    capability: 'Live voice coach',
    excluded: VOICE,
    linkedBy: 'run_mock_interview',
  },
  {
    route: '/api/mock-interview/voice/analyze',
    capability: 'Analyze the voice call',
    excluded: VOICE,
    linkedBy: 'run_mock_interview',
  },
  {
    route: '/api/newsletter/subscribe',
    capability: 'Newsletter sign-up',
    excluded: 'Double opt-in by email for any address; not an account action.',
  },
  {
    route: '/api/send-resource',
    capability: 'Email a resource',
    excluded: 'Email-gated download, open to visitors too.',
    linkedBy: 'list_resources',
  },
  {
    route: '/api/assistant',
    capability: 'In-app assistant chat',
    excluded: 'The in-app assistant runs these same user tools (src/lib/assistant/tools.ts).',
  },
  {
    route: '/api/assistant/action',
    capability: 'In-app assistant action',
    excluded: 'Runs one user tool the panel offered, through executeUserTool.',
  },
];

/**
 * Tools no web capability maps to on their own: the polls behind async tools,
 * and the networking contacts, which the web only writes from Self Mapping.
 */
export const SUPPORTING_TOOLS: readonly string[] = [
  'get_ai_job_result',
  'get_job_search_ai_result',
  'add_networking_contact',
  'update_networking_contact',
  'list_my_networking_contacts',
];

/** Every tool the contract names, including the ones that only link to the web. */
export const USER_UI_PARITY_TOOL_NAMES: ReadonlySet<string> = new Set(
  USER_UI_PARITY.flatMap((entry) =>
    'tools' in entry ? entry.tools : 'linkedBy' in entry && entry.linkedBy ? [entry.linkedBy] : [],
  ),
);

/** What the web does that no user tool does yet. */
export const USER_PARITY_GAPS: readonly UserUiParityEntry[] = USER_UI_PARITY.filter((entry) => 'gap' in entry);
