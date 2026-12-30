import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FeatureJobError } from '@/components/shared/feature-job-error';

describe('FeatureJobError', () => {
  it('announces the failure as an alert with the job message', () => {
    render(<FeatureJobError message="Salary analysis failed" onRetry={vi.fn()} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('title');
    expect(alert).toHaveTextContent('Salary analysis failed');
  });

  it('always offers a retry that hands control back to the page', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<FeatureJobError message="boom" onRetry={onRetry} />);

    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('opens a prefilled report email when given a feature name and no handler', async () => {
    const user = userEvent.setup();
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { value: { assign }, writable: true, configurable: true });
    try {
      render(<FeatureJobError message="boom" onRetry={vi.fn()} reportFeatureName="Salary Radar" />);
      await user.click(screen.getByRole('button', { name: 'report' }));
      expect(assign).toHaveBeenCalledWith('mailto:admin@toptech.es?subject=reportSubject&body=reportBody');
    } finally {
      Object.defineProperty(window, 'location', { value: original, writable: true, configurable: true });
    }
  });

  it('only shows the report action when a handler is provided', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<FeatureJobError message="boom" onRetry={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'report' })).not.toBeInTheDocument();

    const onReport = vi.fn();
    rerender(<FeatureJobError message="boom" onRetry={vi.fn()} onReport={onReport} />);
    await user.click(screen.getByRole('button', { name: 'report' }));
    expect(onReport).toHaveBeenCalledTimes(1);
  });

  it('carries the brand accent so the error stays in the tool context', () => {
    const { container } = render(<FeatureJobError message="boom" onRetry={vi.fn()} />);
    expect(container.querySelector('.bg-accent\\/10')).not.toBeNull();
  });

  it('uses the outline retry button so it does not compete with the primary CTA', () => {
    render(<FeatureJobError message="boom" onRetry={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'retry' })).toHaveClass('border-border');
  });
});
