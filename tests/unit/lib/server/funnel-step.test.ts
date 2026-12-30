// @vitest-environment node
/**
 * Funnel counter writes from Next.js routes (audit CONV-01): a failed
 * increment is retried once, then reported to errorLogs so a broken counter
 * shows up in the daily digest instead of silently under-counting. It never
 * throws into the request it rides on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordFunnelStepFromServer } from '@/lib/server/funnel-step';

type Call = { ref: unknown; args: Record<string, unknown> };

function fakeClient(failures: { record: number; errorLog?: boolean }) {
  const calls: Call[] = [];
  let recordFailures = failures.record;
  const client = {
    mutation: vi.fn(async (ref: unknown, args: Record<string, unknown>) => {
      calls.push({ ref, args });
      if ('step' in args) {
        if (recordFailures > 0) {
          recordFailures -= 1;
          throw new Error('OCC conflict on funnelDailyCounts');
        }
        return null;
      }
      if (failures.errorLog) throw new Error('convex down');
      return null;
    }),
  };
  return { client, calls };
}

beforeEach(() => {
  vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge-secret');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('recordFunnelStepFromServer', () => {
  it('records the step once when the first write succeeds', async () => {
    const { client, calls } = fakeClient({ record: 0 });
    await recordFunnelStepFromServer(client, 'pricing_viewed', '/api/funnel');
    expect(calls.map((c) => c.args)).toEqual([{ bridgeSecret: 'bridge-secret', step: 'pricing_viewed' }]);
  });

  it('retries a failed increment and stops once it lands', async () => {
    const { client, calls } = fakeClient({ record: 1 });
    await recordFunnelStepFromServer(client, 'checkout_started', '/api/billing/checkout');
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.args.step === 'checkout_started')).toBe(true);
  });

  it('reports to errorLogs when every attempt fails, without the request failing', async () => {
    const { client, calls } = fakeClient({ record: 5 });
    await expect(
      recordFunnelStepFromServer(client, 'checkout_started', '/api/billing/checkout'),
    ).resolves.toBeUndefined();
    const report = calls.find((c) => !('step' in c.args));
    expect(report?.args).toMatchObject({
      bridgeSecret: 'bridge-secret',
      feature: 'funnel',
      errorType: 'funnel_record_failed',
      phase: 'checkout_started',
      pageUrl: '/api/billing/checkout',
      errorMessage: expect.stringContaining('OCC conflict'),
    });
  });

  it('never throws even when the error report also fails', async () => {
    const { client } = fakeClient({ record: 5, errorLog: true });
    await expect(recordFunnelStepFromServer(client, 'pricing_viewed', '/api/funnel')).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
