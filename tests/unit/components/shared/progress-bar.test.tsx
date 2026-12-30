import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StepProgressBar } from '@/components/shared/progress-bar';

describe('StepProgressBar', () => {
  const steps = [
    { id: 'a', title: 'Paso A' },
    { id: 'b', title: 'Paso B' },
    { id: 'c', title: 'Paso C' },
  ];

  it('should render step counter and current step title', () => {
    render(<StepProgressBar steps={steps} currentStep={1} />);
    expect(screen.getByText('progress.stepOf')).toBeInTheDocument();
    const titles = screen.getAllByText('Paso B');
    expect(titles.length).toBeGreaterThanOrEqual(1);
  });

  it('should render correct number of progress bars', () => {
    const { container } = render(<StepProgressBar steps={steps} currentStep={0} />);
    const bars = container.querySelectorAll('.flex.gap-1\\.5 > div');
    expect(bars).toHaveLength(3);
  });

  it('should highlight completed and current steps', () => {
    const { container } = render(<StepProgressBar steps={steps} currentStep={1} />);
    const bars = container.querySelectorAll('.flex.gap-1\\.5 > div');
    expect(bars[0]).toHaveClass('bg-accent');
    expect(bars[1]).toHaveClass('bg-accent');
    expect(bars[2]).toHaveClass('bg-border');
  });

  it('should apply custom className', () => {
    const { container } = render(<StepProgressBar steps={steps} currentStep={0} className="mt-8" />);
    expect(container.firstChild).toHaveClass('mt-8');
  });
});
