import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => vi.fn() }));

import { FeatureError } from '@/components/shared/feature-error';

describe('FeatureError', () => {
  it('offers a retry and a way out to the tools when a tool page fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    const reset = vi.fn();
    render(<FeatureError error={new Error('boom')} reset={reset} featureNameKey="cvAnalysis" />);

    await user.click(screen.getByRole('button', { name: 'retry' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'back' })).toHaveAttribute('href', expect.stringMatching(/\/tools$/));
  });
});
