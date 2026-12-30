import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Figures } from '@/components/admin/figures';

describe('Figures', () => {
  it('lists each number with its label and note, numbers in the locale format', () => {
    render(
      <Figures
        aria-label="Resumen"
        items={[
          { label: 'Usuarios', value: 12345, href: '/admin/users' },
          { label: 'aperturas', value: 5, note: '40 %' },
          { label: 'espera', value: '120 ms' },
        ]}
      />,
    );

    const items = within(screen.getByRole('list', { name: 'Resumen' })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(['12.345Usuarios', '5aperturas40 %', '120 msespera']);
    // Only a figure with a page behind it is a link.
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Usuarios/ })).toHaveAttribute('href', '/admin/users');
  });
});
