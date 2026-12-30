import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const css = vi.hoisted(() => ({ loaded: false }));
vi.mock('@/app/globals.css', () => {
  css.loaded = true;
  return {};
});

vi.mock('@/lib/fonts', () => ({ fontVariables: 'font-vars' }));

import GlobalError from '@/app/global-error';

describe('global-error', () => {
  // It replaces the root layout when active, so the root layout's stylesheet is not on the page.
  it('loads the global stylesheet itself', () => {
    expect(css.loaded).toBe(true);
  });

  it('renders its own document with the error copy and a retry button', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('boom')} reset={() => {}} />);
    expect(html).toMatch(/^<html lang="es"/);
    expect(html).toContain('<body');
    expect(html).toContain('<button');
  });
});
