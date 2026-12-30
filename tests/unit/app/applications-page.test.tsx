import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: new URLSearchParams(), replace: vi.fn() }));

vi.mock('convex/react', () => ({ useQuery: () => [] }));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.search }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock('@/components/auth/auth-gate', () => ({
  AuthGate: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/applications/applications-tracker', () => ({
  ApplicationsTracker: (props: {
    filter: string;
    onFilterChange: (filter: string) => void;
    formOpen: boolean;
    openJobId: string | null;
    onFormOpenChange: (open: boolean) => void;
    onOpenJob: (id: string | null) => void;
  }) => (
    <section
      aria-label="tracker"
      data-open={String(props.formOpen)}
      data-job={props.openJobId ?? ''}
      data-filter={props.filter}
    >
      <button onClick={() => props.onFilterChange('applied')}>filter applied</button>
      <button onClick={() => props.onFilterChange('all')}>filter all</button>
      <button onClick={() => props.onFormOpenChange(!props.formOpen)}>toggle form</button>
      <button onClick={() => props.onOpenJob('j9')}>open j9</button>
      <button onClick={() => props.onOpenJob(null)}>close detail</button>
    </section>
  ),
}));

import ApplicationsPage from '@/app/[locale]/(app)/applications/page';

const tracker = () => screen.getByRole('region', { name: 'tracker' });

beforeEach(() => {
  mocks.replace.mockReset();
});

describe('Applications page', () => {
  it('renders the tracker under its own heading, closed by default', () => {
    mocks.search = new URLSearchParams();
    render(<ApplicationsPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'title' })).toBeInTheDocument();
    expect(tracker()).toHaveAttribute('data-open', 'false');
    expect(tracker()).toHaveAttribute('data-job', '');
  });

  it('opens what a deep link names, also when it changes while on the page', () => {
    mocks.search = new URLSearchParams('job=abc123');
    const { rerender } = render(<ApplicationsPage />);
    expect(tracker()).toHaveAttribute('data-job', 'abc123');

    mocks.search = new URLSearchParams('job=def456');
    rerender(<ApplicationsPage />);
    expect(tracker()).toHaveAttribute('data-job', 'def456');

    mocks.search = new URLSearchParams('new=1');
    rerender(<ApplicationsPage />);
    expect(tracker()).toHaveAttribute('data-open', 'true');
  });

  it('keeps the status filter in the URL while an application or the form opens', async () => {
    const user = userEvent.setup();
    mocks.search = new URLSearchParams('status=applied');
    render(<ApplicationsPage />);
    expect(tracker()).toHaveAttribute('data-filter', 'applied');

    await user.click(screen.getByRole('button', { name: 'open j9' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications?job=j9&status=applied', { scroll: false });
    await user.click(screen.getByRole('button', { name: 'filter all' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications', { scroll: false });
  });

  it('puts a chosen filter in the URL and shows everything for an unknown one', async () => {
    const user = userEvent.setup();
    mocks.search = new URLSearchParams('status=nope');
    render(<ApplicationsPage />);
    expect(tracker()).toHaveAttribute('data-filter', 'all');
    await user.click(screen.getByRole('button', { name: 'filter applied' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications?status=applied', { scroll: false });
  });

  it('keeps what is open in the URL, without scrolling', async () => {
    const user = userEvent.setup();
    mocks.search = new URLSearchParams();
    render(<ApplicationsPage />);

    await user.click(screen.getByRole('button', { name: 'toggle form' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications?new=1', { scroll: false });
    await user.click(screen.getByRole('button', { name: 'open j9' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications?job=j9', { scroll: false });
    await user.click(screen.getByRole('button', { name: 'close detail' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/applications', { scroll: false });
  });
});
