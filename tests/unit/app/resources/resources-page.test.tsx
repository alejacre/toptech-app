import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resources = [
  { _id: 'r1', slug: 'cv-ats', title: 'CV ATS', description: 'd', category: 'cv', downloads: 1 },
  { _id: 'r2', slug: 'carta', title: 'Carta modelo', description: 'd', category: 'cover', downloads: 1 },
  { _id: 'r3', slug: 'linkedin', title: 'LinkedIn', description: 'd', category: 'guide', downloads: 1 },
  { _id: 'r4', slug: 'salario', title: 'Salario', description: 'd', category: 'guide', downloads: 1 },
  { _id: 'r5', slug: 'tracker', title: 'Tracker', description: 'd', category: 'tool', downloads: 1 },
];

const nav = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ replace: nav.replace }),
}));
vi.mock('convex/react', () => ({ useQuery: () => resources }));
vi.mock('../../../../convex/_generated/api', () => ({ api: { resourceFiles: { list: 'list' } } }));
vi.mock('@/lib/content/resource-translations', () => ({ localizeResource: (resource: unknown) => resource }));

import ResourcesPage from '@/app/[locale]/(app)/resources/page';

const phoneRow = () => screen.getByTestId('filter-bar-compact');
const cards = () => screen.getAllByRole('link');
const hrefs = () => cards().map((link) => link.getAttribute('href'));

beforeEach(() => {
  nav.search = '';
  nav.replace.mockClear();
});

describe('Resources page filters', () => {
  it('shows all, CVs and guides on phones', () => {
    render(<ResourcesPage />);
    expect(
      within(phoneRow())
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['all', 'cv', 'guide']);
  });

  it('reaches the other categories through the filter sheet', async () => {
    const user = userEvent.setup();
    render(<ResourcesPage />);
    await user.click(within(phoneRow()).getByRole('button', { name: 'trigger' }));
    const dialog = screen.getByRole('dialog', { name: 'filterTitle' });
    expect(within(dialog).getAllByRole('radio')).toHaveLength(5);

    await user.click(within(dialog).getByRole('radio', { name: /tool/ }));
    await user.click(within(dialog).getByRole('button', { name: /^showResults/ }));

    expect(nav.replace).toHaveBeenCalledWith('/resources?category=tool', { scroll: false });
  });

  it('shows the category the URL names, and everything for an unknown one', () => {
    nav.search = 'category=tool';
    const { rerender } = render(<ResourcesPage />);
    expect(hrefs()).toEqual(['/resources/tracker']);
    expect(within(phoneRow()).getByText('current')).toBeInTheDocument();

    nav.search = 'category=nope';
    rerender(<ResourcesPage />);
    expect(cards()).toHaveLength(resources.length);
  });

  it('drops the category from the URL when going back to all of them', async () => {
    nav.search = 'category=guide';
    render(<ResourcesPage />);
    expect(hrefs()).toEqual(['/resources/linkedin', '/resources/salario']);
    await userEvent.setup().click(within(phoneRow()).getByRole('tab', { name: 'all' }));
    expect(nav.replace).toHaveBeenCalledWith('/resources', { scroll: false });
  });

  it('filters straight away from a quick option', async () => {
    const user = userEvent.setup();
    render(<ResourcesPage />);
    await user.click(within(phoneRow()).getByRole('tab', { name: /guide/ }));
    expect(nav.replace).toHaveBeenCalledWith('/resources?category=guide', { scroll: false });
  });
});

describe('Resources page visuals', () => {
  // Pictographs (U+1F300 and up, plus the dingbat and symbol blocks the old icons used).
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  it('marks cards with interface icons, not emoji', async () => {
    const user = userEvent.setup();
    render(<ResourcesPage />);

    cards().forEach((link) => expect(link.querySelector('svg')).not.toBeNull());
    await user.click(within(phoneRow()).getByRole('button', { name: 'trigger' }));
    expect(screen.getByRole('dialog', { name: 'filterTitle' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(EMOJI);
  });

  it('opens with the page title, without a label pill repeating it', () => {
    render(<ResourcesPage />);

    const title = screen.getByRole('heading', { level: 1 });
    expect(title).toHaveClass('text-2xl');
    expect(screen.queryByText('badge')).toBeNull();
  });

  it('keeps phone card text at body and footnote sizes', () => {
    render(<ResourcesPage />);

    const [card] = cards();
    expect(within(card).getByRole('heading', { level: 2 })).toHaveClass('text-base');
    expect(within(card).getByText('d')).toHaveClass('text-sm');
  });
});
