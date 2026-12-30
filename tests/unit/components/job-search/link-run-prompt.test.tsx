import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({ track: vi.fn(), link: vi.fn() }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));

import { LinkRunPrompt } from '@/components/job-search/link-run-prompt';

const jobs = [
  { _id: 'old', company: 'Cabify', role: 'FE', status: 'saved', updatedAt: 1 },
  { _id: 'new', company: 'Glovo', role: 'FE', status: 'applied', updatedAt: 5 },
  { _id: 'gone', company: 'Closed Co', role: 'FE', status: 'closed', updatedAt: 9 },
];

describe('LinkRunPrompt', () => {
  beforeEach(() => {
    mocks.link.mockReset();
    mocks.track.mockClear();
    mockUseMutation.mockReturnValue(mocks.link as never);
    mockUseQuery.mockReturnValue(jobs);
  });

  it('renders nothing without a saved run or without an open application', () => {
    const { container, rerender } = render(<LinkRunPrompt feature="cvRoast" resultId={null} />);
    expect(container).toBeEmptyDOMElement();
    mockUseQuery.mockReturnValue([jobs[2]]);
    rerender(<LinkRunPrompt feature="cvRoast" resultId="r1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('suggests the most recently touched open application and links the run to it', async () => {
    mocks.link.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<LinkRunPrompt feature="cvRoast" resultId="r1" />);

    expect(screen.getByRole('region', { name: 'question' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'yes' }));

    expect(mocks.link).toHaveBeenCalledWith({ feature: 'cvRoast', resultId: 'r1', jobApplicationId: 'new' });
    expect(await screen.findByRole('status')).toHaveTextContent('linked');
    expect(screen.getByRole('link', { name: 'open' })).toHaveAttribute('href', '/applications?job=new');
    expect(mocks.track).toHaveBeenCalledWith(
      'tool_run_linked_to_application',
      { feature: 'cvRoast', source: 'prompt' },
      { persist: false },
    );
  });

  it('shows an error and keeps the prompt when linking fails, and hides on "No"', async () => {
    mocks.link.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    const { container } = render(<LinkRunPrompt feature="salary" resultId="r1" />);

    await user.click(screen.getByRole('button', { name: 'yes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('error');

    await user.click(screen.getByRole('button', { name: 'no' }));
    expect(container).toBeEmptyDOMElement();
  });
});
