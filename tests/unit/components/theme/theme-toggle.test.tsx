import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  theme: 'light',
  setTheme: vi.fn(),
  mounted: true,
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: mocks.theme, resolvedTheme: mocks.theme, setTheme: mocks.setTheme }),
}));

vi.mock('@/hooks/use-mounted', () => ({
  useMounted: () => mocks.mounted,
}));

vi.mock('framer-motion', () => ({
  m: {
    div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
      const domProps = Object.fromEntries(
        Object.entries(props).filter(([k]) => !['initial', 'animate', 'exit', 'transition', 'variants'].includes(k)),
      );
      return <div {...domProps}>{children}</div>;
    },
  },
}));

import { ThemeMenuItems, ThemeToggleDesktop } from '@/components/theme/theme-toggle';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

async function renderOpenMenu() {
  const user = userEvent.setup();
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <ThemeMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  await user.click(screen.getByRole('button', { name: 'open' }));
  return user;
}

describe('ThemeMenuItems', () => {
  beforeEach(() => {
    mocks.theme = 'light';
    mocks.mounted = true;
  });

  it('lists the three themes as radio items with the current one checked', async () => {
    await renderOpenMenu();

    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
    expect(screen.getByRole('menuitemradio', { name: /light/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /dark/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('menuitemradio', { name: /system/ })).toHaveAttribute('aria-checked', 'false');
  });

  it('applies the selected theme through next-themes', async () => {
    const user = await renderOpenMenu();

    await user.click(screen.getByRole('menuitemradio', { name: /dark/ }));
    expect(mocks.setTheme).toHaveBeenCalledWith('dark');
  });

  it('renders nothing before mount so server and client markup match', async () => {
    mocks.mounted = false;
    await renderOpenMenu();

    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0);
  });
});

describe('ThemeToggleDesktop', () => {
  beforeEach(() => {
    mocks.theme = 'light';
    mocks.mounted = true;
  });

  it('marks the active theme and switches on click', async () => {
    const user = userEvent.setup();
    render(<ThemeToggleDesktop />);

    const [light, dark] = screen.getAllByRole('button', { name: 'switchTo' });
    expect(light).toHaveAttribute('aria-pressed', 'true');
    expect(dark).toHaveAttribute('aria-pressed', 'false');

    await user.click(dark);
    expect(mocks.setTheme).toHaveBeenCalledWith('dark');
  });

  it('shows a placeholder before mount', () => {
    mocks.mounted = false;
    render(<ThemeToggleDesktop />);

    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
