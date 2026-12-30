import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('convex/react', () => ({
  useQuery: () => ({
    _id: 'res_1',
    slug: 'cv-template',
    title: 'Plantilla de CV',
    description: 'Una plantilla',
    category: 'cv',
    downloads: 3,
    hidden: false,
    features: ['Dashboard', 'Follow-up'],
  }),
}));
vi.mock('../../../../convex/_generated/api', () => ({ api: { resourceFiles: { getBySlug: 'getBySlug' } } }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'cv-template' }), notFound: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ analytics: { resourceDownloaded: vi.fn() } }));

import ResourceDetailPage from '@/app/[locale]/(app)/resources/[id]/page';

let responseData: Record<string, unknown> = {};
const fetchMock = vi.fn(
  async () => new Response(JSON.stringify({ success: true, data: responseData }), { status: 200 }),
);

function submit(email = 'alice@example.com') {
  fireEvent.change(screen.getByLabelText('emailLabel'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: /downloadButton/ }));
}

function sentBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(String(init.body));
}

describe('resource download newsletter consent', () => {
  beforeEach(() => {
    fetchMock.mockClear();
    responseData = { confirmationEmailSent: false };
    vi.stubGlobal('fetch', fetchMock);
  });

  it('downloads without subscribing unless the visitor ticks the unticked box', async () => {
    render(<ResourceDetailPage />);
    expect(screen.getByRole('checkbox', { name: 'newsletterOptIn' })).toHaveAttribute('aria-checked', 'false');

    submit();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({ slug: 'cv-template', email: 'alice@example.com', newsletterOptIn: false });
    expect(await screen.findByText('downloadStarted')).toBeInTheDocument();
    expect(screen.queryByText('newsletterConfirmHint')).not.toBeInTheDocument();
  });

  it('sends the explicit opt-in and tells the visitor to confirm it by email', async () => {
    responseData = { confirmationEmailSent: true };
    render(<ResourceDetailPage />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'newsletterOptIn' }));

    submit();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({ newsletterOptIn: true });
    expect(await screen.findByText('newsletterConfirmHint')).toBeInTheDocument();
  });

  it('does not promise a confirmation email the server did not send', async () => {
    // Already subscribed, or the subscribe call failed: no email went out.
    responseData = { confirmationEmailSent: false };
    render(<ResourceDetailPage />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'newsletterOptIn' }));

    submit();
    expect(await screen.findByText('downloadStarted')).toBeInTheDocument();
    expect(screen.queryByText('newsletterConfirmHint')).not.toBeInTheDocument();
  });

  it('puts the download form before "what is included" so it is visible without scrolling', () => {
    render(<ResourceDetailPage />);
    const download = screen.getByRole('heading', { name: 'downloadTitle' });
    const includes = screen.getByRole('heading', { name: 'includes' });
    expect(download.compareDocumentPosition(includes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('list')).toHaveTextContent('Dashboard');
  });
});
