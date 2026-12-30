import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandMark } from '@/components/shared/brand-mark';

describe('BrandMark', () => {
  it('is decorative: the visible wordmark next to it already names the link', () => {
    render(
      <a href="#top">
        <BrandMark className="size-8" sizes="32px" />
        <span>TŌPTĒCH</span>
      </a>,
    );

    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.getByRole('link')).toHaveAccessibleName('TŌPTĒCH');
  });
});
