import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Id } from '../../../../convex/_generated/dataModel';

const { mockUseQuery } = vi.hoisted(() => ({ mockUseQuery: vi.fn() }));
vi.mock('convex/react', () => ({ useQuery: mockUseQuery }));

import { NextStepsBanner } from '@/components/shared/next-steps-banner';
import { SmartNextSteps } from '@/components/shared/smart-next-steps';

const jobId = 'job1' as Id<'jobApplications'>;

describe('NextStepsBanner', () => {
  beforeEach(() => mockUseQuery.mockReset());

  it('opens the next tool for the job until that step is done for it', () => {
    mockUseQuery.mockReturnValue({ coverLetter: true, mockInterview: false });
    const { rerender } = render(<NextStepsBanner completedTool="coverLetter" jobId={jobId} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/mock-interview?jobId=job1');

    mockUseQuery.mockReturnValue({ coverLetter: true, mockInterview: true });
    rerender(<NextStepsBanner completedTool="coverLetter" jobId={jobId} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('links the next tool itself for a result with no job, and hides for a page without one', () => {
    mockUseQuery.mockReturnValue(undefined);
    const { rerender } = render(<NextStepsBanner completedTool="resumeBuilder" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/cv-roast');
    expect(screen.getByText('resume')).toBeInTheDocument();

    rerender(<NextStepsBanner completedTool="resumeBuilder" jobId={null} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('SmartNextSteps', () => {
  it('suggests fixing a weak CV first, and opens job steps for the job', () => {
    render(<SmartNextSteps feature="cv" score={40} jobId={jobId} />);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/resume-builder?jobId=job1',
      '/cover-letter?jobId=job1',
      '/mock-interview?jobId=job1',
    ]);
  });

  it('never opens Brand Boost for a job: it reviews a profile', () => {
    render(<SmartNextSteps feature="linkedin" score={10} jobId={jobId} />);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/brand-boost',
      '/cv-roast?jobId=job1',
      '/salary?jobId=job1',
    ]);
  });
});
