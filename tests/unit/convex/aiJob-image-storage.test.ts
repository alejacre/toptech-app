// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `processJob` calls the OpenAI adapter module, so this file stubs that module
 * rather than the network: the request never leaves the action,
 * and what matters is the neutral content the action assembles.
 */
const providerCalls: Array<{ content: Array<{ type: string; mediaType?: string; base64?: string; text?: string }> }> =
  [];

vi.mock('../../../convex/lib/providers/openai', () => ({
  callOpenAI: vi.fn(async (request: { content: unknown[] }) => {
    providerCalls.push(request as (typeof providerCalls)[number]);
    return {
      // A complete LinkedIn payload: the output gate rejects one missing required fields.
      toolInput: {
        overallScore: 70,
        sevenSecondVerdict: 'Perfil claro.',
        subscores: { firstImpression: 70, recruiterAppeal: 70, keywordOptimization: 70 },
        sections: [{ name: 'Headline', score: 70, goods: [], issues: [], suggestions: [] }],
      },
      truncated: false,
      usage: { inputTokens: 1, outputTokens: 1 },
    };
  }),
}));

import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * The only path in the LinkedIn screenshot pipeline with no coverage: the API
 * route uploads screenshots to Convex Storage and stores their ids on the job,
 * then `processJob` must fetch them back and prepend them as image blocks. The
 * model half is covered by the A/B harness (which sends the same images
 * inline); this covers the storage half, including what happens when a stored
 * file has since disappeared.
 */

// A one-pixel PNG: real bytes, so the base64 the action produces is verifiable.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

const TEXT_BLOCK = { type: 'text', text: 'Analiza este perfil de LinkedIn.' };

/** The neutral image part the action must produce from stored bytes. */
function imagePart(mediaType: string) {
  return { type: 'image', mediaType, base64: PNG_BYTES.toString('base64') };
}

function jobFields(imageStorageIds: Id<'_storage'>[]) {
  return {
    type: 'linkedin',
    status: 'pending' as const,
    systemPrompt: 'system',
    userMessage: JSON.stringify([TEXT_BLOCK]),
    toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
    toolChoiceType: 'tool',
    toolChoiceName: 'submit',
    model: 'gpt-5.6-terra',
    maxTokens: 100,
    temperature: 0,
    imageStorageIds,
    createdAt: Date.now(),
  };
}

/** Serve the stored bytes for any Convex Storage URL the action resolves; `failing` URLs answer 500. */
function stubStorageFetch(contentType: string | null, failing: (url: string) => boolean = () => false): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: !failing(url),
      arrayBuffer: async () => PNG_BYTES.buffer.slice(PNG_BYTES.byteOffset, PNG_BYTES.byteOffset + PNG_BYTES.length),
      headers: { get: () => contentType },
    })),
  );
}

async function seedUser(t: ReturnType<typeof makeConvexTest>) {
  return t.run(async (ctx) =>
    ctx.db.insert('users', { email: 'candidate@example.com', createdAt: Date.now() } as never),
  );
}

describe('processJob image rehydration from Convex Storage', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key';
    providerCalls.length = 0;
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('prepends every stored image, in order, ahead of the text the route built', async () => {
    const t = makeConvexTest();
    stubStorageFetch('image/png');
    const userId = await seedUser(t);
    const first = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })));
    const second = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })));
    const jobId = await t.run(async (ctx) =>
      ctx.db.insert('aiJobs', { ...jobFields([first, second]), userId } as never),
    );

    await t.action(internal.aiJob.processJob, { jobId });

    expect(providerCalls).toHaveLength(1);
    const content = providerCalls[0].content;
    expect(content).toHaveLength(3);
    expect(content[0]).toEqual(imagePart('image/png'));
    expect(content[1].type).toBe('image');
    // The route's own content must survive unchanged and stay last: the prompt
    // instructions reference the images as context that precedes them.
    expect(content[2]).toEqual(TEXT_BLOCK);

    const job = await t.run(async (ctx) => ctx.db.get(jobId));
    expect(job?.status).toBe('completed');
  });

  it('falls back to JPEG when storage serves no content type', async () => {
    const t = makeConvexTest();
    stubStorageFetch(null);
    const userId = await seedUser(t);
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })));
    const jobId = await t.run(async (ctx) => ctx.db.insert('aiJobs', { ...jobFields([storageId]), userId } as never));

    await t.action(internal.aiJob.processJob, { jobId });

    expect(providerCalls[0].content[0].mediaType).toBe('image/jpeg');
  });

  it('completes with the remaining images when a stored file has been deleted', async () => {
    const t = makeConvexTest();
    stubStorageFetch('image/jpeg');
    const userId = await seedUser(t);
    const kept = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/jpeg' })));
    const deleted = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/jpeg' }));
      await ctx.storage.delete(id);
      return id;
    });
    const jobId = await t.run(async (ctx) =>
      ctx.db.insert('aiJobs', { ...jobFields([kept, deleted]), userId } as never),
    );

    await t.action(internal.aiJob.processJob, { jobId });

    // Deliberate contract: a vanished screenshot degrades the analysis rather
    // than failing the job, so the user still gets a result. It also means the
    // model may be asked for a visual verdict on fewer images than the UI
    // promised, which is why the A/B harness asserts on visualAnalysis.
    const content = providerCalls[0].content;
    expect(content.filter((part) => part.type === 'image')).toHaveLength(1);
    const job = await t.run(async (ctx) => ctx.db.get(jobId));
    expect(job?.status).toBe('completed');
  });

  it('skips a screenshot Storage cannot serve instead of sending its error body as an image', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const kept = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })));
    const broken = await t.run(async (ctx) => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })));
    // The first fetch (the broken file, listed first) answers 500.
    let fetches = 0;
    stubStorageFetch('image/png', () => fetches++ === 0);
    const jobId = await t.run(async (ctx) =>
      ctx.db.insert('aiJobs', { ...jobFields([broken, kept]), userId } as never),
    );

    await t.action(internal.aiJob.processJob, { jobId });

    expect(providerCalls[0].content).toEqual([imagePart('image/png'), TEXT_BLOCK]);
  });

  it('keeps the images fetched in time and skips the rest once the shared budget is spent', async () => {
    const t = makeConvexTest();
    const userId = await seedUser(t);
    const ids = await t.run(async (ctx) =>
      Promise.all([1, 2, 3].map(() => ctx.storage.store(new Blob([PNG_BYTES], { type: 'image/png' })))),
    );
    // The budget runs out while the second screenshot downloads.
    const budget = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(budget.signal);
    let fetches = 0;
    const fetchSpy = vi.fn(async () => {
      fetches += 1;
      if (fetches === 2) {
        budget.abort(new DOMException('budget spent', 'TimeoutError'));
        throw budget.signal.reason;
      }
      return {
        ok: true,
        arrayBuffer: async () => PNG_BYTES.buffer.slice(PNG_BYTES.byteOffset, PNG_BYTES.byteOffset + PNG_BYTES.length),
        headers: { get: () => 'image/png' },
      };
    });
    vi.stubGlobal('fetch', fetchSpy);
    const jobId = await t.run(async (ctx) => ctx.db.insert('aiJobs', { ...jobFields(ids), userId } as never));

    await t.action(internal.aiJob.processJob, { jobId });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(providerCalls[0].content).toEqual([imagePart('image/png'), TEXT_BLOCK]);
    const job = await t.run(async (ctx) => ctx.db.get(jobId));
    expect(job?.status).toBe('completed');
  });

  it('sends no image block when the job carries no storage ids', async () => {
    const t = makeConvexTest();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const userId = await seedUser(t);
    const jobId = await t.run(async (ctx) => ctx.db.insert('aiJobs', { ...jobFields([]), userId } as never));

    await t.action(internal.aiJob.processJob, { jobId });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(providerCalls[0].content).toEqual([TEXT_BLOCK]);
  });
});
