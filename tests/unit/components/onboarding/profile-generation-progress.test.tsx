import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProfileGenerationProgress } from '@/app/[locale]/(app)/onboarding/_components/profile-generation-progress';

describe('ProfileGenerationProgress', () => {
  it('shows answers done, the profile running with the job status, and the next step pending', () => {
    render(<ProfileGenerationProgress answered={8} status="processing" startedAt={Date.now() - 5_000} />);

    const steps = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual(['answers', 'profile', 'next']);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('status')).toHaveTextContent('status.processing');
    expect(screen.getByRole('status')).toHaveTextContent('elapsed');
    // No fake percentage anywhere.
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('reads as pending before the job exists and hides the timer', () => {
    render(<ProfileGenerationProgress answered={8} status={null} startedAt={undefined} />);
    expect(screen.getByRole('status')).toHaveTextContent('status.pending');
    expect(screen.getByRole('status')).not.toHaveTextContent('elapsed');
  });
});
