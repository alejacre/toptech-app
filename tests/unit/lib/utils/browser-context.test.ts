import { describe, it, expect } from 'vitest';
import { collectBrowserContext } from '@/lib/utils/browser-context';

describe('collectBrowserContext', () => {
  it('collects the navigator and viewport fields error logging depends on', () => {
    const ctx = collectBrowserContext();

    expect(typeof ctx.userAgent).toBe('string');
    expect(ctx.userAgent.length).toBeGreaterThan(0);
    expect(typeof ctx.language).toBe('string');
    expect(typeof ctx.viewportWidth).toBe('number');
    expect(typeof ctx.viewportHeight).toBe('number');
  });
});
