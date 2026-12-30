import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CompanyPillSelector } from '@/components/voice-interview/company-pill-selector';

describe('CompanyPillSelector', () => {
  it('names each company by its text label; the logos are decorative', () => {
    render(<CompanyPillSelector selected={null} onSelect={vi.fn()} />);

    expect(screen.queryAllByRole('img')).toHaveLength(0);
    for (const brand of ['Apple', 'BCG', "L'Oréal", 'Revolut']) {
      expect(screen.getByRole('button', { name: brand })).toBeInTheDocument();
    }
  });
});
