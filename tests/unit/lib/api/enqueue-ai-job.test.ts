import { afterEach, describe, expect, it, vi } from 'vitest';
import { enqueueAiJob } from '@/lib/api/enqueue-ai-job';
import { MODELS_BY_TIER } from '@/lib/constants/ai-models';
import { buildExtractJobParams } from '@/lib/ai/features/extract-job';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

describe('enqueueAiJob', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('queues the job on the model of its tier, with the bridge secret, as the caller', async () => {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge');
    const mutation = vi.fn().mockResolvedValue('job_1');
    const params = buildExtractJobParams({ content: 'Senior analyst at Acme' });

    const jobId = await enqueueAiJob({ mutation }, { type: 'extractJob', tier: 'sonnet', params, mcpContext: 'mcp' });

    expect(jobId).toBe('job_1');
    expect(mutation.mock.calls[0][1]).toMatchObject({
      bridgeSecret: 'bridge',
      type: 'extractJob',
      model: MODELS_BY_TIER.sonnet,
      userMessage: params.userMessage,
      mcpContext: 'mcp',
    });
    expect(mutation.mock.calls[0][1]).not.toHaveProperty('persistContext');
  });

  describe('a refused job with uploaded images', () => {
    const scan = 'kg2scan' as Id<'_storage'>;
    const params = { ...buildExtractJobParams({ content: 'scan' }), imageStorageIds: [scan] };

    it('discards the uploads it no longer needs and rethrows the refusal', async () => {
      vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge');
      const refusal = new Error('Has alcanzado el límite');
      const mutation = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce({ deleted: 1 });

      await expect(enqueueAiJob({ mutation }, { type: 'extractJob', tier: 'haiku', params })).rejects.toBe(refusal);

      expect(mutation).toHaveBeenCalledTimes(2);
      expect(mutation.mock.calls[1]).toEqual([
        api.aiJobs.discardUnusedImages,
        { bridgeSecret: 'bridge', storageIds: [scan] },
      ]);
    });

    it('still surfaces the refusal when the discard fails, and logs the discard failure', async () => {
      const refusal = new Error('Has alcanzado el límite');
      const discardFailure = new Error('network down');
      const mutation = vi.fn().mockRejectedValueOnce(refusal).mockRejectedValueOnce(discardFailure);
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(enqueueAiJob({ mutation }, { type: 'extractJob', tier: 'haiku', params })).rejects.toBe(refusal);

      expect(log).toHaveBeenCalledWith(expect.stringContaining('images'), discardFailure);
      log.mockRestore();
    });

    it('calls no discard for a refused job without images', async () => {
      const mutation = vi.fn().mockRejectedValueOnce(new Error('refused'));

      await expect(
        enqueueAiJob(
          { mutation },
          { type: 'extractJob', tier: 'haiku', params: buildExtractJobParams({ content: 'x' }) },
        ),
      ).rejects.toThrow('refused');

      expect(mutation).toHaveBeenCalledTimes(1);
    });
  });
});
