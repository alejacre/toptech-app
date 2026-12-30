import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition', 'variants'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('next-intl', () => {
  const items = [
    { question: 'Q1', answer: 'A1' },
    { question: 'Q2', answer: 'A2' },
  ];
  const t = (key: string) => key;
  t.raw = () => items;
  return { useTranslations: () => t, useLocale: () => 'es' };
});

vi.mock('@/components/landing/shared/reveal-wrapper', () => ({
  RevealWrapper: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/landing/shared/section-header', () => ({
  SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2>,
}));

import LandingFaqSection from '@/components/landing/faq/landing-faq-section';

describe('LandingFaqSection accessibility', () => {
  it('exposes each question as a heading-wrapped disclosure button', () => {
    render(<LandingFaqSection />);
    const trigger = screen.getByRole('button', { name: 'Q1' });
    expect(trigger.closest('h3')).not.toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-controls');
    expect(screen.queryByText('A1')).not.toBeInTheDocument();
  });

  it('wires aria-expanded and aria-controls to the revealed panel', () => {
    render(<LandingFaqSection />);
    const trigger = screen.getByRole('button', { name: 'Q2' });
    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(trigger.getAttribute('aria-controls') as string);
    expect(panel).not.toBeNull();
    expect(panel).toHaveAttribute('role', 'region');
    expect(panel).toHaveAttribute('aria-labelledby', trigger.id);
    expect(panel).toHaveTextContent('A2');
  });
});
