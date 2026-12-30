// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capturePendingTouch, clearStoredTouch } from '@/lib/acquisition';
import { startCheckout } from '@/lib/billing/start-checkout';

afterEach(() => {
  clearStoredTouch();
  vi.unstubAllGlobals();
});

describe('startCheckout', () => {
  it('sends only the plan and locale: the landing campaign never reaches Stripe', async () => {
    capturePendingTouch({ source: 'linkedin', campaign: 'oct' }, Date.now());
    const fetchMock = vi.fn().mockResolvedValue({ json: async () => ({ error: 'nope' }) });
    vi.stubGlobal('fetch', fetchMock);

    await expect(startCheckout('pro_3m_150', 'es', 'fallback')).rejects.toThrow('nope');

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ planCode: 'pro_3m_150', locale: 'es' });
  });
});
