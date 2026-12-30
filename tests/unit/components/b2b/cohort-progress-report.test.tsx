import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FunctionReturnType } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { CohortProgressReport } from '@/components/b2b/cohort-progress-report';

const mocks = vi.hoisted(() => ({
  useAction: vi.fn(),
  getProgressReport: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useAction: (reference: unknown) => mocks.useAction(reference),
}));

type ProgressReport = FunctionReturnType<typeof api.cohorts.getProgressReport>;
type ProgressRow = ProgressReport['rows'][number];

const organizationId = 'organization-progress-ui' as Id<'organizations'>;
const cohortId = 'cohort-progress-ui' as Id<'cohorts'>;

const defaultFilters = {
  enrollmentStatus: 'active' as const,
  attention: 'all' as const,
  dataCompleteness: 'all' as const,
};

function progressRow(suffix: string): ProgressRow {
  return {
    userId: `user-${suffix}` as Id<'users'>,
    email: `student-${suffix}@example.com`,
    accountCreatedAt: 1_700_000_000_000,
    activationStatus: 'activated',
    activatedAt: 1_700_000_100_000,
    lastActivityAt: 1_700_000_200_000,
    onboardingStatus: 'completed',
    cv: { count: 2, latestAt: 1_700_000_200_000 },
    linkedin: { count: 1, latestAt: 1_700_000_150_000 },
    applications: { total: 3, active: 2, applied: 1, interviewing: 1, offers: 0, closed: 1 },
    preparation: { jobsWithPreparation: 2, fullyPreparedJobs: 1, maxCompletedSteps: 5 },
    dataCompleteness: 'complete',
    nextStep: 'continue_applications',
    enrollmentId: `enrollment-${suffix}` as Id<'cohortEnrollments'>,
    enrollmentStatus: 'active',
    enrolledAt: 1_700_000_050_000,
    attention: { status: 'on_track', reasons: [] },
  };
}

function progressReport({
  rows = [progressRow('one')],
  visibility = 'full',
  consentPolicy = 'org_admin_role_exempt',
  isDone = true,
  cursor = '',
  consentRequired = 0,
  consentIneligible = 0,
  scannedCompleteness = 'complete',
  returnedCompleteness = rows.length > 0 ? 'complete' : 'empty',
}: {
  rows?: ProgressRow[];
  visibility?: ProgressReport['access']['progressVisibility'];
  consentPolicy?: ProgressReport['access']['consentPolicy'];
  isDone?: boolean;
  cursor?: string;
  consentRequired?: number;
  consentIneligible?: number;
  scannedCompleteness?: ProgressReport['dataCompleteness']['scannedStudentMetrics'];
  returnedCompleteness?: ProgressReport['dataCompleteness']['returnedStudentMetrics'];
} = {}): ProgressReport {
  const auditedStudentReads = rows.length;
  return {
    scope: {
      organizationId,
      organizationName: 'Progress Academy',
      cohortId,
      cohortName: 'Spring cohort',
      cohortStatus: 'active',
      role: consentPolicy === 'org_admin_role_exempt' ? 'org_admin' : 'coordinator',
    },
    filters: { ...defaultFilters, inactiveBefore: null },
    access: {
      readerRole: consentPolicy === 'org_admin_role_exempt' ? 'org_admin' : 'coordinator',
      consentPolicy,
      progressVisibility: visibility,
      metricScope: 'account_lifetime',
      readAudit: auditedStudentReads > 0 ? 'recorded' : 'no_progress_read',
      auditedStudentReads,
    },
    page: {
      limit: 25,
      filtering: 'post_scan',
      scannedCount: rows.length + consentRequired + consentIneligible,
      eligibleCount: rows.length + consentRequired + consentIneligible,
      returnedCount: rows.length,
      continueCursor: cursor,
      isDone,
      pageStatus: null,
    },
    exclusions: {
      unlinkedEnrollments: 0,
      inactiveStudentMemberships: 0,
      missingUsers: 0,
      consentRequired,
      consentIneligible,
    },
    dataCompleteness: {
      cohortPage: isDone ? 'complete' : 'partial',
      scannedStudentMetrics: scannedCompleteness,
      returnedStudentMetrics: returnedCompleteness,
    },
    readCeiling: {
      maxStudentsPerPage: 25,
      maxEnrollmentRowsRead: 26,
      maxEnrollmentPageBytes: 262_144,
      activityDocumentsPerSource: 9,
      progressDocumentsPerStudent: 65,
      consentDocumentsPerStudent: consentPolicy === 'coordinator_consent_required' ? 3 : 0,
      finalizeDocumentsPerStudent: consentPolicy === 'coordinator_consent_required' ? 6 : 3,
      progressStudents: rows.length,
      queryTransactions: rows.length > 0 ? 9 : 1,
      maxScopeDocuments: 30,
      maxProgressDocuments: rows.length * 65,
      maxFinalizeDocuments: rows.length * 6,
      maxDocuments: 30 + rows.length * 71,
    },
    rows,
  };
}

describe('CohortProgressReport', () => {
  const getProgressReport = mocks.getProgressReport;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useAction.mockReturnValue(getProgressReport);
  });

  it('loads only after an explicit user action and renders compact access signals', async () => {
    const user = userEvent.setup();
    getProgressReport.mockResolvedValue(progressReport());

    render(<CohortProgressReport cohortId={cohortId} />);

    expect(getProgressReport).not.toHaveBeenCalled();
    expect(screen.getByText('idleDescription')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'load' }));

    await waitFor(() =>
      expect(getProgressReport).toHaveBeenCalledWith({
        cohortId,
        limit: 25,
        filters: defaultFilters,
      }),
    );
    expect(await screen.findByText('student-one@example.com')).toBeInTheDocument();
    expect(screen.getByText('consentPolicy.org_admin_role_exempt')).toBeInTheDocument();
    expect(screen.getByText('visibility.full')).toBeInTheDocument();
    expect(screen.getByText('metricScope.account_lifetime')).toBeInTheDocument();
  });

  it('shows an error without automatic retry and retries only after another click', async () => {
    const user = userEvent.setup();
    getProgressReport.mockRejectedValueOnce(new Error('private failure')).mockResolvedValueOnce(progressReport());

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('errorDescription');
    expect(screen.queryByText('private failure')).not.toBeInTheDocument();
    expect(getProgressReport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'retry' }));

    expect(await screen.findByText('student-one@example.com')).toBeInTheDocument();
    expect(getProgressReport).toHaveBeenCalledTimes(2);
  });

  it('surfaces withheld completeness with partial visibility', async () => {
    const user = userEvent.setup();
    getProgressReport.mockResolvedValue(
      progressReport({
        visibility: 'partial',
        consentPolicy: 'coordinator_consent_required',
        consentRequired: 1,
        scannedCompleteness: 'withheld',
      }),
    );

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));

    expect(await screen.findByText('visibility.partial')).toBeInTheDocument();
    expect(screen.getByText('completeness.withheld')).toBeInTheDocument();
    expect(screen.getByText('exclusions.consentRequired')).toBeInTheDocument();
  });

  it('renders an honest none state when every eligible row is withheld', async () => {
    const user = userEvent.setup();
    getProgressReport.mockResolvedValue(
      progressReport({
        rows: [],
        visibility: 'none',
        consentPolicy: 'coordinator_consent_required',
        consentRequired: 2,
        scannedCompleteness: 'withheld',
        returnedCompleteness: 'withheld',
      }),
    );

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));

    expect(await screen.findByText('visibility.none')).toBeInTheDocument();
    expect(screen.getAllByText('completeness.withheld')).toHaveLength(2);
    expect(screen.getByText('rows.emptyDescription')).toBeInTheDocument();
  });

  it('keeps pagination available for an empty intermediate filtered page', async () => {
    const user = userEvent.setup();
    getProgressReport
      .mockResolvedValueOnce(
        progressReport({ rows: [], isDone: false, cursor: 'cursor-after-empty', returnedCompleteness: 'empty' }),
      )
      .mockResolvedValueOnce(progressReport({ rows: [progressRow('after-empty')] }));

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));

    expect(await screen.findByText('rows.emptyContinueDescription')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'pagination.loadMore' }));

    expect(await screen.findByText('student-after-empty@example.com')).toBeInTheDocument();
    expect(getProgressReport).toHaveBeenNthCalledWith(2, {
      cohortId,
      cursor: 'cursor-after-empty',
      limit: 25,
      filters: defaultFilters,
    });
  });

  it('appends cursor pages using the filters from the loaded report', async () => {
    const user = userEvent.setup();
    getProgressReport
      .mockResolvedValueOnce(progressReport({ isDone: false, cursor: 'cursor-page-two' }))
      .mockResolvedValueOnce(progressReport({ rows: [progressRow('two')] }));

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));
    expect(await screen.findByText('student-one@example.com')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'pagination.loadMore' }));

    expect(await screen.findByText('student-two@example.com')).toBeInTheDocument();
    expect(screen.getByText('student-one@example.com')).toBeInTheDocument();
    expect(getProgressReport).toHaveBeenNthCalledWith(2, {
      cohortId,
      cursor: 'cursor-page-two',
      limit: 25,
      filters: defaultFilters,
    });
  });

  it('explains that loading is an audited read and keeps the explicit load gate', () => {
    render(<CohortProgressReport cohortId={cohortId} />);

    expect(screen.getByText('idleDescription')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'load' })).toBeInTheDocument();
    expect(getProgressReport).not.toHaveBeenCalled();
  });

  it('renders the scope caveat, then student rows, and keeps access details collapsed until requested', async () => {
    const user = userEvent.setup();
    getProgressReport.mockResolvedValue(progressReport());

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));

    const row = await screen.findByText('student-one@example.com');
    const scopeNote = screen.getByText('metricScope.account_lifetime');
    const consentCard = screen.getByText('consentPolicy.org_admin_role_exempt');
    const exclusions = screen.getByText('exclusions.title');
    expect(scopeNote.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.compareDocumentPosition(consentCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.compareDocumentPosition(exclusions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(consentCard).not.toBeVisible();
    expect(exclusions).not.toBeVisible();
    expect(row).toBeVisible();

    const toggle = screen.getByRole('button', { name: 'details.toggleShow' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panelId = toggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();

    await user.click(toggle);

    const openToggle = screen.getByRole('button', { name: 'details.toggleHide' });
    expect(openToggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(panelId as string)).toContainElement(consentCard);
    expect(consentCard).toBeVisible();
    expect(exclusions).toBeVisible();
    expect(getProgressReport).toHaveBeenCalledTimes(1);
  });

  it('orders students needing attention first by default and re-sorts client-side without another read', async () => {
    const user = userEvent.setup();
    const onTrack = progressRow('alpha');
    const needsAttention: ProgressRow = {
      ...progressRow('mid'),
      lastActivityAt: 1_700_000_100_000,
      attention: { status: 'needs_attention', reasons: [] },
    };
    const unknown: ProgressRow = {
      ...progressRow('beta'),
      lastActivityAt: null,
      dataCompleteness: 'truncated',
      attention: { status: 'unknown', reasons: [] },
    };
    getProgressReport.mockResolvedValue(progressReport({ rows: [onTrack, unknown, needsAttention] }));

    render(<CohortProgressReport cohortId={cohortId} />);
    await user.click(screen.getByRole('button', { name: 'load' }));
    await screen.findByText('student-mid@example.com');

    const renderedEmails = () =>
      screen.getAllByRole('article').map((article) => within(article).getByRole('heading', { level: 4 }).textContent);

    expect(screen.getByLabelText('rows.sortLabel')).toHaveValue('attention');
    expect(renderedEmails()).toEqual([
      'student-mid@example.com',
      'student-alpha@example.com',
      'student-beta@example.com',
    ]);

    await user.selectOptions(screen.getByLabelText('rows.sortLabel'), 'email');
    expect(renderedEmails()).toEqual([
      'student-alpha@example.com',
      'student-beta@example.com',
      'student-mid@example.com',
    ]);

    await user.selectOptions(screen.getByLabelText('rows.sortLabel'), 'activity');
    expect(renderedEmails()).toEqual([
      'student-alpha@example.com',
      'student-mid@example.com',
      'student-beta@example.com',
    ]);

    expect(getProgressReport).toHaveBeenCalledTimes(1);
  });

  it('does not read when filters change or the component rerenders', async () => {
    const user = userEvent.setup();
    getProgressReport.mockResolvedValue(progressReport());
    const view = render(<CohortProgressReport cohortId={cohortId} />);

    await user.selectOptions(screen.getByLabelText('filters.enrollmentStatus'), 'completed');
    await user.selectOptions(screen.getByLabelText('filters.attention'), 'needs_attention');
    await user.selectOptions(screen.getByLabelText('filters.dataCompleteness'), 'truncated');
    fireEvent.change(screen.getByLabelText('filters.inactiveBefore'), { target: { value: '2026-08-01' } });
    view.rerender(<CohortProgressReport cohortId={cohortId} />);

    expect(getProgressReport).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'load' }));
    await waitFor(() => expect(getProgressReport).toHaveBeenCalledTimes(1));
    expect(getProgressReport).toHaveBeenCalledWith({
      cohortId,
      limit: 25,
      filters: {
        enrollmentStatus: 'completed',
        attention: 'needs_attention',
        dataCompleteness: 'truncated',
        inactiveBefore: new Date('2026-08-01T00:00:00').getTime(),
      },
    });
  });
});
