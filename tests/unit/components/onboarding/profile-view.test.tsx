import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Doc } from '../../../../convex/_generated/dataModel';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

vi.mock('next-intl', async (orig) => orig());
vi.mock('convex/react', () => ({ useMutation: () => vi.fn().mockResolvedValue(null) }));

import { ProfileView } from '@/app/[locale]/(app)/onboarding/_components/profile-view';

const PROFILE = {
  summary: 'Backend engineer moving to staff.',
  structuredProfile: {
    sector: 'Fintech',
    targetRole: 'Backend engineer',
    seniorityLevel: 'senior',
    yearsOfExperience: 8,
    primaryObjective: 'promotion',
    jobSearchStatus: 'open',
    keySkills: ['Go', 'Postgres'],
    painPoints: ['Visibility'],
    aspirations: { trackPreference: 'ic', targetRole: 'same', targetSeniority: 'staff' },
  },
} as unknown as Doc<'userProfiles'>;

function renderProfile(locale: TestLocale = 'es') {
  return renderWithIntl(<ProfileView profile={PROFILE} onRedo={vi.fn()} />, locale);
}

describe('ProfileView accessible names', () => {
  it('names every edit button after the field it edits', () => {
    renderProfile();

    const edits = screen.getAllByRole('button', { name: /^Editar / });
    expect(edits).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Editar Resumen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar Experiencia (años)' })).toBeInTheDocument();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAccessibleName();
    }
  });

  it('translates the edit labels in every locale', () => {
    renderProfile('en');
    expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(12);
  });

  it('names the remove and add buttons while editing tags', async () => {
    renderProfile();
    await userEvent.click(screen.getByRole('button', { name: 'Editar Habilidades clave' }));

    const remove = screen.getByRole('button', { name: 'Quitar Go' });
    expect(remove).toBeInTheDocument();
    const editor = remove.closest('div.space-y-3') as HTMLElement;
    for (const button of within(editor).getAllByRole('button')) {
      expect(button).toHaveAccessibleName();
    }
  });
});

// UX-08: an empty field used to show a bare "-" with no way in except the hidden pencil.
describe('ProfileView empty fields', () => {
  const EMPTY = {
    ...PROFILE,
    structuredProfile: { ...PROFILE.structuredProfile, jobSearchStatus: '', keySkills: [], painPoints: [] },
  } as unknown as Doc<'userProfiles'>;

  it('offers to add a value instead of a dash, and the prompt opens the editor', async () => {
    renderWithIntl(<ProfileView profile={EMPTY} onRedo={vi.fn()} />, 'es');

    expect(screen.queryByText('-')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Añadir Estado de búsqueda' })).toHaveTextContent('Añadir');
    expect(screen.getByRole('button', { name: 'Añadir Retos actuales' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Añadir Habilidades clave' }));
    expect(screen.getByPlaceholderText('Añadir...')).toBeInTheDocument();
  });

  it('translates the prompt', () => {
    renderWithIntl(<ProfileView profile={EMPTY} onRedo={vi.fn()} />, 'en');
    expect(screen.getByRole('button', { name: 'Add Key skills' })).toHaveTextContent('Add');
  });
});
