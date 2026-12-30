import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isLoading: false, isAuthenticated: true }));

vi.mock('framer-motion', () => ({
  m: { div: ({ children }: React.PropsWithChildren) => <div>{children}</div> },
}));
vi.mock('@/hooks/use-guest-first-auth', () => ({ useGuestFirstAuth: () => auth }));
vi.mock('@/components/loading', () => ({ default: ({ variant }: { variant: string }) => <p>loading:{variant}</p> }));
vi.mock('@/components/auth/entitlement-gate', () => ({
  EntitlementGate: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/auth/guest-preview', () => ({
  GuestPreview: ({ children, variant }: React.PropsWithChildren<{ variant: string }>) => (
    <div data-variant={variant}>{children}</div>
  ),
}));

import { ToolPage } from '@/components/tools/tool-page';
import { WizardProgress } from '@/components/tools/wizard-progress';
import type { ToolRunView } from '@/lib/tool-run/use-tool-run';

function renderPage(run: Partial<React.ComponentProps<typeof ToolPage>['run']> & { view: ToolRunView }) {
  const retry = vi.fn();
  render(
    <ToolPage
      tool="coverLetter"
      subtitle="sub"
      run={{ error: null, planLimited: false, retry, jobStatus: null, jobStartedAt: undefined, ...run }}
      preview={<p>sample</p>}
      form={
        <div>
          <WizardProgress
            steps={[
              { id: 'a', title: 'A' },
              { id: 'b', title: 'B' },
            ]}
            currentStep={1}
          />
          <p>wizard</p>
        </div>
      }
      result={<p>saved letter</p>}
    />,
  );
  return { retry };
}

describe('ToolPage', () => {
  it('shows the form with the wizard step bar above it', () => {
    renderPage({ view: 'form' });
    expect(screen.getByRole('heading', { level: 1, name: 'links.coverLetter' })).toBeInTheDocument();
    expect(screen.getByText('wizard')).toBeInTheDocument();
    const bar = screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === 'progress.stepOf');
    // The bar sits in the page's slot, before the form, not inside the wizard.
    expect(bar.compareDocumentPosition(screen.getByText('wizard')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the run's error with a retry above the form", async () => {
    const { retry } = renderPage({ view: 'form', error: 'No hemos podido' });
    expect(screen.getByRole('alert')).toHaveTextContent('No hemos podido');
    await userEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('shows the plan notice when the plan has no uses left', () => {
    renderPage({ view: 'form', planLimited: true });
    expect(screen.getByRole('link', { name: /cta/ })).toHaveAttribute('href', '/pricing');
  });

  it('shows the progress of a running job, then the result', () => {
    renderPage({ view: 'loading' });
    expect(screen.getByText('loading:coverLetter')).toBeInTheDocument();
    expect(screen.queryByText('wizard')).toBeNull();
  });

  it('shows the result view', () => {
    renderPage({ view: 'result' });
    expect(screen.getByText('saved letter')).toBeInTheDocument();
  });

  it('gives a guest the preview, marked paid when the Free plan has no uses', () => {
    auth.isAuthenticated = false;
    renderPage({ view: 'form' });
    auth.isAuthenticated = true;
    expect(screen.getByText('sample').parentElement).toHaveAttribute('data-variant', 'paid');
    expect(screen.queryByText('wizard')).toBeNull();
  });
});
