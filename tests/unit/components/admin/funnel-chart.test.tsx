import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockUseQuery } from '../../../mocks/convex';
import { FunnelChart } from '@/components/admin/funnel-chart';

beforeEach(() => {
  mockUseQuery.mockReset();
  mockUseQuery.mockReturnValue([
    { feature: 'cvRoast', started: 10, completed: 7, errors: 1, conversionRate: 70 },
    { feature: 'salary', started: 0, completed: 0, errors: 0, conversionRate: 0 },
  ]);
});

describe('FunnelChart', () => {
  it('shows started vs completed per active tool for the last 30 days by default', () => {
    render(<FunnelChart />);
    expect(screen.getByText('7/10 (70%)')).toBeInTheDocument();
    expect(mockUseQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 30 });
  });

  it('reloads with one click on another period, without a select', async () => {
    const user = userEvent.setup();
    render(<FunnelChart />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    const [seven] = screen.getAllByRole('radio');
    await user.click(seven);
    expect(mockUseQuery).toHaveBeenLastCalledWith(expect.anything(), { days: 7 });
  });
});
