import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminPanel } from '@/components/admin/admin-panel';
import { SegmentedControl } from '@/components/admin/segmented-control';

describe('AdminPanel', () => {
  it('is a region named by its heading, with its actions and body', () => {
    render(
      <AdminPanel title="Campañas" actions={<button type="button">Actualizar</button>}>
        <p>Tabla</p>
      </AdminPanel>,
    );

    const panel = screen.getByRole('region', { name: 'Campañas' });
    expect(within(panel).getByRole('heading', { level: 2, name: 'Campañas' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
    expect(within(panel).getByText('Tabla')).toBeInTheDocument();
  });

  it('holds a segmented period control in the header, outside the body', () => {
    render(
      <AdminPanel
        title="Campañas"
        actions={
          <SegmentedControl
            aria-label="Periodo"
            value={30}
            onChange={() => {}}
            options={[
              { value: 7, label: '7 días' },
              { value: 30, label: '30 días' },
            ]}
          />
        }
      >
        <p>Tabla</p>
      </AdminPanel>,
    );
    const heading = screen.getByRole('heading', { name: 'Campañas' });
    const period = screen.getByRole('radiogroup', { name: 'Periodo' });
    expect(heading.parentElement?.parentElement).toContainElement(period);
    expect(screen.getByText('Tabla').parentElement).not.toContainElement(period);
  });

  it('keeps how to read the panel in a tooltip, out of its name', () => {
    render(
      <AdminPanel title="Campañas" info="El % compara con las altas.">
        <p>Tabla</p>
      </AdminPanel>,
    );
    expect(screen.getByRole('region', { name: 'Campañas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'moreInfo' })).toHaveAccessibleDescription('El % compara con las altas.');
  });
});
