// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { cn } from '@/lib/utils';

/**
 * cn is a thin wrapper around clsx + tailwind-merge. We don't retest clsx
 * (undefined/null/array handling is covered upstream). What's worth testing
 * is the tailwind-merge behavior — that's our actual value-add.
 */
describe('cn utility — tailwind-merge behavior', () => {
  it('should merge conflicting Tailwind utilities, keeping the last', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4');
    expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500');
  });

  it('should preserve variant modifiers when base utility is overridden', () => {
    expect(cn('bg-red-500 hover:bg-red-600', 'bg-blue-500')).toBe('hover:bg-red-600 bg-blue-500');
  });

  it('should resolve arbitrary-value conflicts', () => {
    expect(cn('p-[10px]', 'p-4')).toBe('p-4');
  });
});
