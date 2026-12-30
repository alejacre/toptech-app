import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminListSkeleton } from '@/components/admin/admin-list-skeleton';

describe('AdminListSkeleton', () => {
  it('announces one loading status and draws placeholder rows in the list frame', () => {
    const { container } = render(<AdminListSkeleton rows={5} />);

    expect(screen.getByRole('status', { name: 'default' })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-skeleton-row]')).toHaveLength(5);
  });

  it('names what is loading when told', () => {
    render(<AdminListSkeleton label="Cargando usuarios" />);

    expect(screen.getByRole('status', { name: 'Cargando usuarios' })).toBeInTheDocument();
  });
});
