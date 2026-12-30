import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RoleBrowser } from '@/components/self-mapping/role-browser';

const addContact = vi.fn(async () => 'contact_1');
vi.mock('convex/react', () => ({ useMutation: () => addContact }));
vi.mock('@/i18n/navigation', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

const role = (title: string, fit: number) => ({
  title,
  fit,
  why: 'why',
  transferableSkills: [],
  atsKeywords: [],
  companies: [{ name: 'Factorial', why: 'w' }],
  contactTitles: ['Recruiter'],
});

function renderBrowser(onDiscard = vi.fn(), onSave = vi.fn()) {
  render(
    <RoleBrowser
      selfMapId={'map_1' as never}
      roles={[role('CSM', 86), role('L&D', 80)]}
      discarded={[]}
      savedTitles={['csm']}
      canSave
      onSave={onSave}
      onDiscard={onDiscard}
    />,
  );
  return { onDiscard, onSave };
}

describe('RoleBrowser', () => {
  it('discards a role only with a reason', () => {
    const { onDiscard } = renderBrowser();
    const article = screen.getByRole('article');
    fireEvent.click(article.querySelector('button:nth-of-type(2)')!);
    const confirm = screen.getAllByRole('button', { name: 'confirm' }).at(-1)!;
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'reasons.pay' }).at(-1)!);
    fireEvent.click(confirm);
    expect(onDiscard).toHaveBeenCalledWith({ title: 'CSM', reason: 'reasons.pay' });
  });

  it('keeps the open role when a role above it leaves the list', () => {
    const props = {
      selfMapId: 'map_1' as never,
      discarded: [],
      savedTitles: [],
      canSave: true,
      onSave: vi.fn(),
      onDiscard: vi.fn(),
    };
    const { rerender } = render(<RoleBrowser {...props} roles={[role('CSM', 86), role('L&D', 80), role('Ops', 70)]} />);
    fireEvent.click(screen.getByRole('button', { name: /^L&D/ }));
    expect(within(screen.getByRole('article')).getByRole('heading', { level: 2 })).toHaveTextContent('L&D');

    rerender(<RoleBrowser {...props} roles={[role('L&D', 80), role('Ops', 70)]} />);
    expect(within(screen.getByRole('article')).getByRole('heading', { level: 2 })).toHaveTextContent('L&D');
    expect(screen.getByRole('button', { name: /^L&D/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows a role already saved as a target, whatever its casing', () => {
    renderBrowser();
    expect(screen.getAllByRole('button', { name: 'saved' })[0]).toBeDisabled();
  });
});

describe('Add to tracker', () => {
  it('saves the person the user found, only once they wrote a name', async () => {
    renderBrowser();
    const article = screen.getByRole('article');
    const [addButton] = within(article).getAllByRole('button', { name: /add/ });
    fireEvent.click(addButton!);
    const save = within(article).getByRole('button', { name: 'save' });
    expect(save).toBeDisabled();
    fireEvent.change(within(article).getByRole('textbox', { name: 'name' }), { target: { value: 'Ana Pérez' } });
    fireEvent.click(save);
    await waitFor(() => expect(within(article).queryByRole('button', { name: 'save' })).toBeNull());
    expect(addContact).toHaveBeenCalledWith({
      selfMapId: 'map_1',
      roleTitle: 'CSM',
      company: 'Factorial',
      contactTitle: 'CSM',
      name: 'Ana Pérez',
      linkedinUrl: undefined,
    });
  });
});
