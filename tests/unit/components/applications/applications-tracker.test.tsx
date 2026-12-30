import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';
import {
  JOB_APPLICATION_TEXT_LIMITS,
  JOB_APPLICATION_VALIDATION_ERROR,
} from '../../../../convex/lib/jobApplicationValidation';

// Each Convex function gets its own stable spy, keyed by name, so a test can make
// one mutation fail and assert the exact contract of another. The real useAiJob
// runs on top of the `aiJobs:getStatus` row a test sets in `extractJob`.
const convex = vi.hoisted(() => ({
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  extractJob: undefined as { status: string; result?: Record<string, unknown> } | undefined,
  reportError: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useMutation: (ref: unknown) => (convex.mutations[getFunctionName(ref as never)] ??= vi.fn()),
  useQuery: (ref: unknown, args: unknown) =>
    args !== 'skip' && getFunctionName(ref as never) === 'aiJobs:getStatus' ? convex.extractJob : undefined,
}));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => convex.reportError }));
// Keys stand in for the copy; the over-length message also shows the field and limit it names.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    key === 'createError.tooLong' ? `${key}: ${values?.field} ${values?.max}` : key,
  useLocale: () => 'es',
  useFormatter: () => ({
    dateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('es', options).format(value),
  }),
}));

import { ApplicationsTracker } from '@/components/applications/applications-tracker';
import {
  toApplicationFilter,
  type ApplicationFilter,
  type ApplicationRow,
} from '@/components/applications/application-list';

/** Holds what is open the way the page holds it in the URL: opening an application closes the form. */
function Tracker({ jobs, open = false }: { jobs: ApplicationRow[]; open?: boolean }) {
  const [formOpen, setFormOpen] = useState(open);
  const [openJobId, setOpenJobId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ApplicationFilter>('all');
  return (
    <ApplicationsTracker
      jobs={jobs}
      filter={filter}
      onFilterChange={setFilter}
      formOpen={formOpen}
      onFormOpenChange={setFormOpen}
      openJobId={openJobId}
      onOpenJob={(id) => {
        setOpenJobId(id);
        if (id) setFormOpen(false);
      }}
    />
  );
}

const jobs: ApplicationRow[] = [
  { _id: 'j1' as Id<'jobApplications'>, company: 'Acme', role: 'Backend', status: 'saved' },
  { _id: 'j2' as Id<'jobApplications'>, company: 'Globex', role: 'Data', status: 'applied' },
];

function mutation(name: string) {
  return (convex.mutations[name] ??= vi.fn());
}

/** Stubs /api/extract-job with one JSON reply (msw fails on unhandled requests). */
function stubExtractResponse(reply: Record<string, unknown>) {
  const fetchMock = vi.fn().mockResolvedValue({ json: async () => reply });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

type User = ReturnType<typeof userEvent.setup>;

/** Starts an import in the given mode; the extraction job stays unsettled until the test sets `extractJob`. */
async function startImport(user: User, mode: 'url' | 'text', input: string) {
  if (mode === 'text') await user.click(screen.getByRole('button', { name: 'import.toggleText' }));
  const field = screen.getByRole('textbox', {
    name: mode === 'url' ? 'import.urlPlaceholder' : 'import.textPlaceholder',
  });
  await user.type(field, input);
  await user.click(screen.getByRole('button', { name: 'import.extractBtn' }));
}

beforeEach(() => {
  for (const name of Object.keys(convex.mutations)) delete convex.mutations[name];
  convex.extractJob = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApplicationsTracker', () => {
  describe('status filter', () => {
    it('reads the filter from the URL and ignores a value that is not a filter', () => {
      expect(toApplicationFilter('interviewing')).toBe('interviewing');
      expect(toApplicationFilter('nope')).toBe('all');
      expect(toApplicationFilter(null)).toBe('all');
    });

    it('shows no filters while there is nothing to filter', () => {
      render(<Tracker jobs={[]} />);
      expect(screen.queryByTestId('filter-bar-compact')).not.toBeInTheDocument();
      expect(screen.getByText('empty.desc')).toBeInTheDocument();
    });

    const pipeline: ApplicationRow[] = [
      ...jobs,
      {
        _id: 'j3' as Id<'jobApplications'>,
        company: 'Initech',
        role: 'QA',
        status: 'interviewing',
      },
      { _id: 'j4' as Id<'jobApplications'>, company: 'Umbrella', role: 'Ops', status: 'rejected' },
      { _id: 'j5' as Id<'jobApplications'>, company: 'Hooli', role: 'PM', status: 'wishlist' },
    ];
    const phoneRow = () => screen.getByTestId('filter-bar-compact');

    it('offers active, interviews and all on phones', () => {
      render(<Tracker jobs={pipeline} />);
      expect(
        within(phoneRow())
          .getAllByRole('tab')
          .map((tab) => tab.textContent),
      ).toEqual(['tabs.active', 'tabs.interviewing', 'tabs.all']);
    });

    it('shows only the applications still in progress under "active"', async () => {
      const user = userEvent.setup();
      render(<Tracker jobs={pipeline} />);
      await user.click(within(phoneRow()).getByRole('tab', { name: /tabs\.active/ }));

      for (const company of ['Acme', 'Globex', 'Initech', 'Hooli']) {
        expect(screen.getByRole('link', { name: new RegExp(company) })).toBeInTheDocument();
      }
      expect(screen.queryByRole('link', { name: /Umbrella/ })).not.toBeInTheDocument();
    });

    it('reaches every status from the filter sheet and keeps it visible once applied', async () => {
      const user = userEvent.setup();
      render(<Tracker jobs={pipeline} />);
      await user.click(within(phoneRow()).getByRole('button', { name: 'trigger' }));
      const dialog = screen.getByRole('dialog', { name: 'filterTitle' });
      expect(within(dialog).getAllByRole('radio')).toHaveLength(9);

      await user.click(within(dialog).getByRole('radio', { name: /tabs\.rejected/ }));
      await user.click(within(dialog).getByRole('button', { name: /^showResults/ }));

      expect(screen.getByRole('link', { name: /Umbrella/ })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Acme/ })).not.toBeInTheDocument();
      expect(within(phoneRow()).getByText('current')).toBeInTheDocument();
    });
  });

  // UX-07: rows are links (open in a new tab, deep-linkable); delete sits behind a row menu, not next to the chevron.
  it('renders each application as a deep link to its detail', () => {
    render(<Tracker jobs={jobs} />);
    expect(screen.getByRole('link', { name: /Acme/ })).toHaveAttribute('href', '/applications?job=j1');
    expect(screen.getByRole('link', { name: /Globex/ })).toHaveAttribute('href', '/applications?job=j2');
  });

  it('keeps delete behind a named row menu, with the confirmation', async () => {
    const user = userEvent.setup();
    render(<Tracker jobs={jobs} />);
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();

    const menus = screen.getAllByRole('button', { name: 'rowActions' });
    expect(menus).toHaveLength(2);
    await user.click(menus[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'deleteJob' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('confirmDelete');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('labels every new-application field and marks the required ones', async () => {
    const user = userEvent.setup();
    render(<Tracker jobs={jobs} />);

    await user.click(screen.getByRole('button', { name: /addOffer/ }));

    expect(screen.getByRole('textbox', { name: 'fields.company' })).toBeRequired();
    expect(screen.getByRole('textbox', { name: 'fields.role' })).toBeRequired();
    expect(screen.getByRole('textbox', { name: 'fields.location' })).not.toBeRequired();
    expect(screen.getByRole('button', { name: 'fields.status' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'cancel' })).toBeInTheDocument();
  });

  // The form takes no more than the create mutation accepts, so typing never earns a "too long" refusal.
  it.each([
    ['fields.company', 'company'],
    ['fields.role', 'role'],
    ['fields.location', 'location'],
    ['fields.jobDescription', 'jobDescription'],
    ['fields.url', 'url'],
  ] as const)('stops %s at the length the server accepts', async (name, field) => {
    const user = userEvent.setup();
    render(<Tracker jobs={jobs} open />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name });

    await user.click(input);
    await user.paste('x'.repeat(JOB_APPLICATION_TEXT_LIMITS[field] + 1));

    expect(input.value).toHaveLength(JOB_APPLICATION_TEXT_LIMITS[field]);
  });

  it('folds the offer quality review into the add form instead of a separate evaluator', async () => {
    const user = userEvent.setup();
    render(<Tracker jobs={jobs} open />);

    // Opened by the deep link: no extra click needed.
    expect(screen.getByRole('button', { name: /addOffer/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('region', { name: 'result.checklistTitle' })).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'fields.jobDescription' }), 'Build APIs in Go');
    const checklist = screen.getByRole('region', { name: 'result.checklistTitle' });
    expect(checklist).toHaveTextContent('result.descriptionDetailMissing');
    expect(checklist).toHaveTextContent('result.referenceMissing');

    await user.type(screen.getByRole('textbox', { name: 'fields.url' }), 'https://jobs.example.com/1');
    expect(checklist).toHaveTextContent('result.referencePresent');
  });

  it('returns focus to the application row when Escape closes its detail', async () => {
    const user = userEvent.setup();
    render(<Tracker jobs={jobs} />);
    const row = screen.getByRole('link', { name: /Acme/ });

    await user.click(row);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(row).toHaveFocus();
  });
});

describe('ApplicationsTracker save failures', () => {
  // The server refuses input the form allows. That is the user's to fix, not an
  // API failure: name the field instead of filing an error-log row per attempt.
  it.each([
    {
      input: 'a URL without a scheme',
      rejection: { field: 'url', reason: 'INVALID_URL' },
      message: 'createError.invalidUrl',
      invalid: [{ role: 'textbox', name: 'fields.url' }],
      fill: async (user: User) => {
        await user.type(screen.getByRole('textbox', { name: 'fields.role' }), 'Backend');
        await user.type(screen.getByRole('textbox', { name: 'fields.url' }), 'jobs.example.com/1');
      },
      fix: async (user: User) => {
        await user.clear(screen.getByRole('textbox', { name: 'fields.url' }));
        await user.type(screen.getByRole('textbox', { name: 'fields.url' }), 'https://jobs.example.com/1');
      },
    },
    {
      // Typing stops at the cap; an import fills the field past it.
      input: 'an imported role over 160 characters',
      rejection: { field: 'role', reason: 'TOO_LONG' },
      message: 'createError.tooLong: fields.role 160',
      invalid: [{ role: 'textbox', name: 'fields.role' }],
      fill: async (user: User, rerender: () => void) => {
        stubExtractResponse({ success: true, jobId: 'ai1' });
        await startImport(user, 'text', 'Backend role at Acme');
        convex.extractJob = { status: 'completed', result: { role: 'R'.repeat(161) } };
        rerender();
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'fields.role' })).toHaveValue('R'.repeat(161)));
      },
      fix: async (user: User) => {
        await user.type(screen.getByRole('textbox', { name: 'fields.role' }), '{Backspace}');
      },
    },
    {
      input: 'a minimum salary above the maximum',
      rejection: { field: 'salaryRange', reason: 'INVALID_RANGE' },
      message: 'createError.salaryRange',
      invalid: [
        { role: 'spinbutton', name: 'fields.salaryMin' },
        { role: 'spinbutton', name: 'fields.salaryMax' },
      ],
      fill: async (user: User, rerender: () => void) => {
        stubExtractResponse({ success: true, jobId: 'ai1' });
        await startImport(user, 'text', 'Backend role at Acme, 60k to 50k');
        convex.extractJob = { status: 'completed', result: { role: 'Backend', salaryMin: 60000, salaryMax: 50000 } };
        rerender();
        expect(await screen.findByRole('spinbutton', { name: 'fields.salaryMax' })).toHaveValue(50000);
      },
      // Either bound can settle the range, so editing one clears both.
      fix: async (user: User) => {
        await user.type(screen.getByRole('spinbutton', { name: 'fields.salaryMin' }), '{Backspace}');
      },
    },
  ])(
    'names the field to fix until the user edits it, without reporting an error, for $input',
    async ({ rejection, message, invalid, fill, fix }) => {
      const user = userEvent.setup();
      mutation('jobApplications:create').mockRejectedValueOnce(
        new ConvexError({ code: JOB_APPLICATION_VALIDATION_ERROR, ...rejection }),
      );
      const { rerender } = render(<Tracker jobs={jobs} open />);

      await user.type(screen.getByRole('textbox', { name: 'fields.company' }), 'Acme');
      await fill(user, () => rerender(<Tracker jobs={jobs} open />));
      await user.click(screen.getByRole('button', { name: 'saveJob' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      for (const field of invalid) {
        expect(screen.getByRole(field.role, { name: field.name })).toHaveAttribute('aria-invalid', 'true');
      }
      expect(screen.getByRole('textbox', { name: 'fields.company' })).not.toHaveAttribute('aria-invalid', 'true');
      expect(convex.reportError).not.toHaveBeenCalled();

      // Editing another field leaves the refusal standing.
      await user.type(screen.getByRole('textbox', { name: 'fields.company' }), ' Labs');
      expect(screen.getByRole('alert')).toHaveTextContent(message);

      // Editing the refused field retires it: the server has not seen the new value.
      await fix(user);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      for (const field of invalid) {
        expect(screen.getByRole(field.role, { name: field.name })).not.toHaveAttribute('aria-invalid');
      }
    },
  );

  // Anything else (the network, a lapsed session) is unexpected: say so and report it.
  it.each([
    ['a network failure', new Error('network down')],
    ['another server refusal', new ConvexError('Not authenticated')],
  ])('keeps the form and its values and reports %s', async (_case, failure) => {
    const user = userEvent.setup();
    mutation('jobApplications:create').mockRejectedValueOnce(failure);
    render(<Tracker jobs={jobs} open />);

    await user.type(screen.getByRole('textbox', { name: 'fields.company' }), 'Acme');
    await user.type(screen.getByRole('textbox', { name: 'fields.role' }), 'Backend');
    await user.type(screen.getByRole('textbox', { name: 'fields.url' }), 'https://jobs.example.com/1');
    await user.click(screen.getByRole('button', { name: 'saveJob' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('tracking.error');
    expect(screen.getByRole('textbox', { name: 'fields.company' })).toHaveValue('Acme');
    expect(screen.getByRole('textbox', { name: 'fields.role' })).toHaveValue('Backend');
    expect(screen.getByRole('textbox', { name: 'fields.url' })).toHaveValue('https://jobs.example.com/1');
    expect(screen.getByRole('textbox', { name: 'fields.url' })).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'saveJob' })).toBeEnabled();
    expect(convex.reportError).toHaveBeenCalledWith({
      feature: 'jobTracker',
      errorType: 'api_error',
      error: failure,
      phase: 'job_create',
    });
  });

  it('shows the delete error and reports it when the delete mutation rejects', async () => {
    const user = userEvent.setup();
    const failure = new Error('network down');
    mutation('jobApplications:remove').mockRejectedValueOnce(failure);
    render(<Tracker jobs={jobs} />);

    await user.click(screen.getAllByRole('button', { name: 'rowActions' })[1]);
    await user.click(await screen.findByRole('menuitem', { name: 'deleteJob' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'confirm' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('deleteError');
    expect(mutation('jobApplications:remove')).toHaveBeenCalledWith({ id: 'j2' });
    expect(convex.reportError).toHaveBeenCalledWith({
      feature: 'jobTracker',
      errorType: 'api_error',
      error: failure,
      phase: 'job_delete',
    });
  });
});

describe('ApplicationsTracker create payload', () => {
  it('sends trimmed values, drops blanks and opens the new application', async () => {
    const user = userEvent.setup();
    mutation('jobApplications:create').mockResolvedValueOnce('j3');
    stubExtractResponse({ success: true, jobId: 'ai1' });
    const { rerender } = render(<Tracker jobs={jobs} open />);

    // The salary fields only appear once an import filled one of them.
    await startImport(user, 'text', 'Backend role at Acme, from 50k');
    convex.extractJob = { status: 'completed', result: { salaryMin: 50000 } };
    rerender(<Tracker jobs={jobs} open />);
    expect(await screen.findByRole('spinbutton', { name: 'fields.salaryMax' })).toHaveValue(null);

    await user.type(screen.getByRole('textbox', { name: 'fields.company' }), '  Acme  ');
    await user.type(screen.getByRole('textbox', { name: 'fields.role' }), 'Backend');
    await user.click(screen.getByRole('button', { name: 'saveJob' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /addOffer/ })).toHaveAttribute('aria-expanded', 'false'),
    );
    expect(mutation('jobApplications:create')).toHaveBeenCalledWith({
      company: 'Acme',
      role: 'Backend',
      location: undefined,
      status: 'saved',
      jobDescription: expect.any(String),
      salaryMin: 50000,
      salaryMax: undefined,
      url: undefined,
      referral: undefined,
    });

    // The live list delivers the new row; its detail opens without another click.
    const created: ApplicationRow = {
      _id: 'j3' as Id<'jobApplications'>,
      company: 'Acme',
      role: 'Backend',
      status: 'saved',
    };
    rerender(<Tracker jobs={[...jobs, created]} open />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('ApplicationsTracker import from an offer', () => {
  it.each([
    ['an unreachable URL', { success: false, error: 'fetch_failed' }, 'import.errorFetch'],
    ['any other refusal', { success: false, error: 'rate_limited' }, 'import.errorGeneric'],
    ['a reply without a job', { success: true }, 'import.errorGeneric'],
  ])('posts the trimmed URL and explains %s', async (_case, reply, message) => {
    const user = userEvent.setup();
    const fetchMock = stubExtractResponse(reply);
    render(<Tracker jobs={jobs} open />);

    await startImport(user, 'url', '  https://jobs.example.com/1  ');

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/extract-job', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://jobs.example.com/1' }),
    });
    expect(screen.getByRole('button', { name: 'import.extractBtn' })).toBeEnabled();
  });

  it('prefills what the offer states, keeps what it omits and links the imported URL', async () => {
    const user = userEvent.setup();
    stubExtractResponse({ success: true, jobId: 'ai1' });
    const { rerender } = render(<Tracker jobs={jobs} open />);

    await user.type(screen.getByRole('textbox', { name: 'fields.location' }), 'Madrid');
    await startImport(user, 'url', '  https://jobs.example.com/1  ');
    expect(screen.getByRole('button', { name: /import.extracting/ })).toBeDisabled();

    convex.extractJob = {
      status: 'completed',
      result: { company: 'Acme', role: 'Backend', salaryMin: 40000, salaryMax: 50000, salaryPeriod: 'annual' },
    };
    rerender(<Tracker jobs={jobs} open />);

    expect(await screen.findByText('import.success')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'fields.company' })).toHaveValue('Acme');
    expect(screen.getByRole('textbox', { name: 'fields.role' })).toHaveValue('Backend');
    expect(screen.getByRole('textbox', { name: 'fields.location' })).toHaveValue('Madrid');
    expect(screen.getByRole('spinbutton', { name: 'fields.salaryMin' })).toHaveValue(40000);
    expect(screen.getByRole('spinbutton', { name: 'fields.salaryMax' })).toHaveValue(50000);
    expect(screen.getByRole('textbox', { name: 'fields.url' })).toHaveValue('https://jobs.example.com/1');
  });

  it('keeps the typed URL when the offer was pasted as text', async () => {
    const user = userEvent.setup();
    const fetchMock = stubExtractResponse({ success: true, jobId: 'ai1' });
    const { rerender } = render(<Tracker jobs={jobs} open />);

    await user.type(screen.getByRole('textbox', { name: 'fields.url' }), 'https://jobs.example.com/typed');
    await startImport(user, 'text', 'Backend role at Acme');
    convex.extractJob = { status: 'completed', result: { company: 'Acme', role: 'Backend' } };
    rerender(<Tracker jobs={jobs} open />);

    expect(await screen.findByText('import.success')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'fields.url' })).toHaveValue('https://jobs.example.com/typed');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/extract-job',
      expect.objectContaining({ body: JSON.stringify({ text: 'Backend role at Acme' }) }),
    );
  });

  it('explains a failed extraction job and lets the user import again', async () => {
    const user = userEvent.setup();
    stubExtractResponse({ success: true, jobId: 'ai1' });
    const { rerender } = render(<Tracker jobs={jobs} open />);

    await startImport(user, 'url', 'https://jobs.example.com/1');
    convex.extractJob = { status: 'failed' };
    rerender(<Tracker jobs={jobs} open />);

    expect(await screen.findByText('import.errorGeneric')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'import.extractBtn' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'fields.company' })).toHaveValue('');
  });
});
