// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { ERROR_LOG_READ_CAP } from '../../../convex/errorLogs';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { makeConvexTest } from '../_convex-test-setup';

/** The JSON body of each email posted to Resend's API. */
const emailSend = vi.fn();

const browserInfo = {
  userAgent: 'test-agent',
  platform: 'test',
  language: 'es',
  viewportWidth: 1280,
  viewportHeight: 720,
};

describe('errorLogs.getDigestData', () => {
  it('correlates only an attributed error with its failed AI job, without identity data', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const email = 'candidate@example.test';
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email,
        normalizedEmail: email,
        name: 'Synthetic Candidate',
        createdAt: now - 60_000,
      }),
    );
    const errorDetail =
      'attempt 1: gpt-5.6-luna: ResumeOutputInvariantError: unsupported-source-claim@sections[0].rewrite(certification)';

    await t.run(async (ctx) => {
      await ctx.db.insert('aiJobs', {
        userId,
        type: 'cvRoast',
        status: 'failed',
        systemPrompt: 'synthetic system prompt',
        userMessage: 'synthetic user message',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5.6-luna',
        maxTokens: 100,
        temperature: 0,
        error: AI_JOB_ERRORS.malformedToolOutput,
        errorDetail,
        createdAt: now - 2_000,
        completedAt: now - 1_000,
        payloadRetentionState: 'scheduled',
        payloadRetentionAt: now + 60_000,
      });
      await ctx.db.insert('errorLogs', {
        feature: 'cvRoast',
        errorType: 'ai_error',
        errorMessage: AI_JOB_ERRORS.malformedToolOutput,
        userId,
        browserInfo,
        pageUrl: 'https://toptech.test/es/cv-roast',
        timestamp: now,
        phase: 'api_call',
        status: 'new',
      });
      await ctx.db.insert('errorLogs', {
        feature: 'cvRoast',
        errorType: 'ai_error',
        errorMessage: AI_JOB_ERRORS.malformedToolOutput,
        browserInfo,
        pageUrl: 'https://toptech.test/es/cv-roast',
        timestamp: now + 1,
        phase: 'api_call',
        status: 'new',
      });
    });

    const result = await t.query(internal.errorLogs.getDigestData, {});

    expect(result).toEqual({
      total: 2,
      truncated: false,
      byFeature: {
        cvRoast: {
          count: 2,
          samples: [AI_JOB_ERRORS.malformedToolOutput, `${AI_JOB_ERRORS.malformedToolOutput} — ${errorDetail}`],
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain(email);
    expect(JSON.stringify(result)).not.toContain('Synthetic Candidate');
  });

  it('keeps the generic code and deduplicates samples when no job can be correlated', async () => {
    const t = makeConvexTest();
    const now = Date.now();

    await t.run(async (ctx) => {
      for (let index = 0; index < 4; index += 1) {
        await ctx.db.insert('errorLogs', {
          feature: 'cvRoast',
          errorType: 'ai_error',
          errorMessage: AI_JOB_ERRORS.malformedToolOutput,
          browserInfo,
          pageUrl: 'https://toptech.test/es/cv-roast',
          timestamp: now - index,
          phase: 'api_call',
          status: 'new',
        });
      }
    });

    const result = await t.query(internal.errorLogs.getDigestData, {});

    expect(result.byFeature.cvRoast).toEqual({
      count: 4,
      samples: [AI_JOB_ERRORS.malformedToolOutput],
    });
  });

  it('gives every reported feature its own bucket, whatever name the public route accepted', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    // Rows stored before ingestion was restricted may hold any 1-100 character
    // string: prototype names, '$' and non-ASCII names, and a raw name shaped
    // like an escaped bucket must each keep their own bucket.
    const features = ['__proto__', 'constructor', '$where', 'café', '?"$where"', 'cvRoast'];

    await t.run(async (ctx) => {
      for (const feature of features) {
        await ctx.db.insert('errorLogs', {
          feature,
          errorType: 'render_error',
          errorMessage: `boom in ${feature}`,
          browserInfo,
          pageUrl: 'https://toptech.test/es',
          timestamp: now,
          phase: 'render',
          status: 'new',
        });
      }
    });

    const result = await t.query(internal.errorLogs.getDigestData, {});

    expect(result).toEqual({
      total: 6,
      truncated: false,
      byFeature: {
        '?"__proto__"': { count: 1, samples: ['boom in __proto__'] },
        constructor: { count: 1, samples: ['boom in constructor'] },
        '?"$where"': { count: 1, samples: ['boom in $where'] },
        '?"caf\\u00e9"': { count: 1, samples: ['boom in café'] },
        '?"?\\"$where\\""': { count: 1, samples: ['boom in ?"$where"'] },
        cvRoast: { count: 1, samples: ['boom in cvRoast'] },
      },
    });
  });
});

describe('errorLogs.getStats', () => {
  it('counts every stored feature and phase under its own returnable key', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.test', isAdmin: true }));
    // The prototype, '$' and non-ASCII names from the digest test above,
    // in both feature and phase.
    const reports = [
      { feature: 'cvRoast', phase: 'api_call' },
      { feature: 'cvRoast', phase: 'api_call' },
      { feature: 'constructor', phase: '$where' },
      { feature: '__proto__', phase: 'café' },
      { feature: '$where', phase: 'constructor' },
      { feature: 'café', phase: '__proto__' },
    ];
    await t.run(async (ctx) => {
      for (const { feature, phase } of reports) {
        await ctx.db.insert('errorLogs', {
          feature,
          errorType: 'render_error',
          errorMessage: 'boom',
          browserInfo,
          pageUrl: 'https://toptech.test/es',
          timestamp: now,
          phase,
          status: 'new',
        });
      }
    });

    const stats = await t.withIdentity({ subject: adminId }).query(api.errorLogs.getStats, {});

    expect(stats).toEqual({
      total: 6,
      byStatus: { new: 6, reviewed: 0, resolved: 0 },
      byFeature: { cvRoast: 2, constructor: 1, '?"__proto__"': 1, '?"$where"': 1, '?"caf\\u00e9"': 1 },
      byPhase: { api_call: 2, constructor: 1, '?"__proto__"': 1, '?"$where"': 1, '?"caf\\u00e9"': 1 },
      recentCount: 6,
      truncated: false,
    });
  });
});

describe('errorLogs read cap', () => {
  // Public routes write these rows; a flood must not push the digest or the
  // admin stats past the per-query read limit.
  async function seedFlood(t: ReturnType<typeof makeConvexTest>) {
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < ERROR_LOG_READ_CAP + 2; i++) {
        await ctx.db.insert('errorLogs', {
          feature: 'cvRoast',
          errorType: 'render_error',
          errorMessage: 'boom',
          browserInfo,
          pageUrl: 'https://toptech.test/es',
          timestamp: now - i,
          phase: 'render',
          status: 'new',
        });
      }
    });
  }

  it('reads at most the cap for the digest and says the count is partial', async () => {
    const t = makeConvexTest();
    await seedFlood(t);

    const result = await t.query(internal.errorLogs.getDigestData, {});

    expect(result.total).toBe(ERROR_LOG_READ_CAP);
    expect(result.truncated).toBe(true);
  });

  it('reads at most the cap for the admin stats and says the count is partial', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.test', isAdmin: true }));
    await seedFlood(t);

    const stats = await t.withIdentity({ subject: adminId }).query(api.errorLogs.getStats, {});

    expect(stats.total).toBe(ERROR_LOG_READ_CAP);
    expect(stats.truncated).toBe(true);
  });
});

describe('errorLogs.list', () => {
  it('finds rows of a feature and status that sit behind newer rows of another status', async () => {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.test', isAdmin: true }));
    const now = Date.now();
    await t.run(async (ctx) => {
      const insert = (status: 'new' | 'resolved', feature: string, i: number) =>
        ctx.db.insert('errorLogs', {
          feature,
          errorType: 'ai_error',
          errorMessage: `error ${i}`,
          browserInfo,
          pageUrl: 'https://toptech.test/es/cv-roast',
          timestamp: now + i,
          phase: 'api_call',
          status,
        });
      for (let i = 0; i < 3; i++) await insert('new', 'cvRoast', i);
      for (let i = 3; i < 13; i++) await insert('resolved', 'cvRoast', i);
      await insert('new', 'salary', 13);
    });
    const list = (args: { feature?: string; status?: string; limit?: number }) =>
      t.withIdentity({ subject: adminId }).query(api.errorLogs.list, args);

    const found = await list({ feature: 'cvRoast', status: 'new', limit: 2 });

    expect(found.map((log) => log.errorMessage)).toEqual(['error 2', 'error 1']);
    expect(await list({ feature: 'cvRoast', status: 'unknown' })).toEqual([]);
    // Every status together, still newest first.
    const all = await list({ feature: 'cvRoast', limit: 12 });
    expect(all.map((log) => log.errorMessage)).toEqual(Array.from({ length: 12 }, (_, i) => `error ${12 - i}`));
  });
});

describe('sendErrorDigest.sendDigest', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('ERROR_DIGEST_TO', 'ops@example.com');
    emailSend.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        emailSend(JSON.parse(init.body as string));
        return Response.json({ id: 'digest' });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('labels known features and renders any other reported name as text, never as markup', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      for (const feature of ['<a href="https://evil.example">x</a>', 'constructor', 'cvRoast']) {
        await ctx.db.insert('errorLogs', {
          feature,
          errorType: 'render_error',
          errorMessage: 'boom',
          browserInfo,
          pageUrl: 'https://toptech.test/es',
          timestamp: Date.now(),
          phase: 'render',
          status: 'new',
        });
      }
    });

    await t.action(internal.sendErrorDigest.sendDigest, {});

    expect(emailSend).toHaveBeenCalledTimes(1);
    const [{ to, html }] = emailSend.mock.calls[0] as [{ to: string[]; html: string }];
    expect(to).toEqual(['ops@example.com']);
    expect(html).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;x&lt;/a&gt;</td>');
    expect(html).not.toContain('<a href="https://evil.example"');
    expect(html).toContain('>constructor</td>');
    expect(html).toContain('>CV Roast</td>');
  });
});
