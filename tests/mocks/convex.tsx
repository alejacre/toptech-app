import React from 'react';
import { vi } from 'vitest';

// Mock Convex hooks
const convexMocks = vi.hoisted(() => ({
  mockUseQuery: vi.fn(),
  mockUseMutation: vi.fn(() => vi.fn()),
  mockUseAction: vi.fn(() => vi.fn()),
}));
export const mockUseQuery = convexMocks.mockUseQuery;
export const mockUseMutation = convexMocks.mockUseMutation;
export const mockUseAction = convexMocks.mockUseAction;

vi.mock('convex/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('convex/react')>();
  return {
    ...actual,
    useQuery: (...args: unknown[]) => mockUseQuery(...(args as Parameters<typeof mockUseQuery>)),
    useMutation: (...args: unknown[]) => mockUseMutation(...(args as Parameters<typeof mockUseMutation>)),
    useAction: (...args: unknown[]) => mockUseAction(...(args as Parameters<typeof mockUseAction>)),
  };
});

// Mock Convex provider wrapper for component tests
export function MockConvexProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
