import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeAll, afterAll, vi } from 'vitest';
import { server } from './mocks/server';

// How long findBy… and waitFor wait for the page before they fail. The default second is too short on a loaded machine;
// a test that passes does not wait longer.
configure({ asyncUtilTimeout: 5_000 });

// Establish API mocking before all tests. Real network traffic must fail loudly
// (an un-mocked fetch is a test defect), but inline payloads are not network:
// @react-pdf/renderer loads its layout WASM from a `data:` URI, so those pass
// through instead of failing the suite.
beforeAll(() =>
  server.listen({
    onUnhandledRequest(request, print) {
      if (/^(data|blob|file):/i.test(request.url) || request.url.includes(';base64,')) return;
      print.error();
    },
  }),
);

// Reset any request handlers between tests
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.clearAllMocks();
  // Restore spyOn spies to their originals. Required since vitest 4: vi.spyOn
  // on an already-spied method returns the SAME mock, so a leaked spy whose
  // implementation re-captures and calls the "original" recurses into itself
  // (stack overflow). Restoring after each test keeps spies from stacking.
  vi.restoreAllMocks();
});

// Clean up after all tests
afterAll(() => server.close());

// Convex/lib suites opt into the node environment (`@vitest-environment node`)
// where there is no window; browser shims below only apply under jsdom.
const win = typeof window !== 'undefined' ? window : undefined;

// Mock window.matchMedia
if (win)
  Object.defineProperty(win, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

// Node 22+ exposes an experimental global localStorage/sessionStorage that is
// non-functional unless the process runs with --localstorage-file. When it
// shadows jsdom's implementation (e.g. running Vitest instead
// of `bun run test`), storage calls throw. Replace any non-functional storage
// with an in-memory implementation so the suite behaves the same regardless
// of how vitest is invoked.
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number) {
    return [...this.store.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

for (const name of ['localStorage', 'sessionStorage'] as const) {
  const isFunctional = (() => {
    try {
      globalThis[name].setItem('__probe__', '1');
      globalThis[name].removeItem('__probe__');
      return typeof globalThis[name].clear === 'function';
    } catch {
      return false;
    }
  })();
  if (!isFunctional) {
    Object.defineProperty(globalThis, name, { writable: true, value: new MemoryStorage() });
    if (win) Object.defineProperty(win, name, { writable: true, value: globalThis[name] });
  }
}

// Mock IntersectionObserver
class MockIntersectionObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
if (win)
  Object.defineProperty(win, 'IntersectionObserver', {
    writable: true,
    value: MockIntersectionObserver,
  });

// Mock ResizeObserver
class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
if (win)
  Object.defineProperty(win, 'ResizeObserver', {
    writable: true,
    value: MockResizeObserver,
  });

// Mock scrollTo
if (win)
  Object.defineProperty(win, 'scrollTo', {
    writable: true,
    value: vi.fn(),
  });

// Mock next-intl navigation wrappers (per-file mocks may still override).
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement('a', { href, ...props }, children),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  redirect: vi.fn(),
  getPathname: ({ href }: { href: string }) => href,
}));

// Mock next-intl
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
  useFormatter: () => ({
    dateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('es', options).format(value),
  }),
}));
