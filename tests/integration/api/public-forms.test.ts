import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  setupIntegrationMocks,
  resetIntegrationMocks,
  mockConvexMutation,
  mockAuthenticatedUser,
  makeJsonRequest,
  silenceConsoleError,
} from './integration-helpers';

setupIntegrationMocks();

import { POST as subscribe } from '@/app/api/newsletter/subscribe/route';
import { POST as feedback } from '@/app/api/feedback/route';
import { POST as unsubscribe } from '@/app/api/unsubscribe/route';

/**
 * Browser-facing forms go through these routes (IP rate limited) instead of
 * calling the Convex mutations directly. Each route must pass the bridge
 * secret, validate the body, and never turn a Convex failure into a 500 with
 * internal detail.
 */
describe('public form routes', () => {
  let rateLimitAllowed = true;
  let restore: () => void;

  beforeEach(() => {
    resetIntegrationMocks();
    rateLimitAllowed = true;
    mockConvexMutation('ipRateLimit:checkAndIncrement', async () => ({ allowed: rateLimitAllowed, remaining: 1 }));
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge-secret');
    restore = silenceConsoleError();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    restore();
  });

  describe('POST /api/newsletter/subscribe', () => {
    const URL = 'http://localhost:3000/api/newsletter/subscribe';

    it('forwards a valid email through the server bridge', async () => {
      const spy = vi.fn(async () => ({ success: true, alreadySubscribed: false, pendingConfirmation: true }));
      mockConvexMutation('newsletter:subscribe', spy);
      const res = await subscribe(makeJsonRequest(URL, { email: 'reader@example.com', locale: 'en' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, pendingConfirmation: true });
      expect(spy).toHaveBeenCalledWith({
        bridgeSecret: 'bridge-secret',
        email: 'reader@example.com',
        locale: 'en',
        source: 'footer',
      });
    });

    it('rejects malformed bodies before touching Convex', async () => {
      const spy = vi.fn();
      mockConvexMutation('newsletter:subscribe', spy);
      expect((await subscribe(makeJsonRequest(URL, { email: 5 }))).status).toBe(400);
      expect((await subscribe(makeJsonRequest(URL, { email: 'a@b.co', locale: 'de' }))).status).toBe(400);
      expect((await subscribe(new NextRequest(URL, { method: 'POST', body: 'x' }))).status).toBe(400);
      expect(spy).not.toHaveBeenCalled();
    });

    it('returns 429 when the IP window is exhausted', async () => {
      rateLimitAllowed = false;
      const res = await subscribe(makeJsonRequest(URL, { email: 'reader@example.com' }));
      expect(res.status).toBe(429);
    });
  });

  describe('POST /api/feedback', () => {
    const URL = 'http://localhost:3000/api/feedback';
    const valid = { message: 'The roast missed my certifications section', pageUrl: 'https://www.toptech.es/cv-roast' };

    it('forwards valid feedback with the bridge secret', async () => {
      const spy = vi.fn(async () => ({ success: true, feedbackId: 'f1' }));
      mockConvexMutation('feedback:submit', spy);
      const res = await feedback(makeJsonRequest(URL, { ...valid, feature: 'cvRoast' }));
      expect(res.status).toBe(200);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ bridgeSecret: 'bridge-secret', feature: 'cvRoast' }));
    });

    it('bounds message length and feature values', async () => {
      const spy = vi.fn();
      mockConvexMutation('feedback:submit', spy);
      expect((await feedback(makeJsonRequest(URL, { ...valid, message: 'x'.repeat(2001) }))).status).toBe(400);
      expect((await feedback(makeJsonRequest(URL, { ...valid, message: 'short' }))).status).toBe(400);
      expect((await feedback(makeJsonRequest(URL, { ...valid, feature: 'admin' }))).status).toBe(400);
      expect(spy).not.toHaveBeenCalled();
    });

    describe('hourly budget shared with the submit_feedback MCP tool', () => {
      function recordBuckets(denyKey?: string) {
        const buckets: Array<{ ip: string; endpoint: string }> = [];
        mockConvexMutation('ipRateLimit:checkAndIncrement', async (args) => {
          const { ip, endpoint } = args as { ip: string; endpoint: string };
          buckets.push({ ip, endpoint });
          return { allowed: ip !== denyKey, remaining: 1 };
        });
        return buckets;
      }

      it('counts a signed-in request per IP and in the user bucket for this route', async () => {
        mockAuthenticatedUser({ userId: 'user_fb' });
        const buckets = recordBuckets();
        mockConvexMutation('feedback:submit', async () => ({ success: true }));
        expect((await feedback(makeJsonRequest(URL, valid))).status).toBe(200);
        expect(buckets).toContainEqual({ ip: 'user:user_fb', endpoint: '/api/feedback' });
        expect(buckets.filter((bucket) => bucket.ip !== 'user:user_fb')).toHaveLength(1);
      });

      it('refuses with 429 before saving when the signed-in user bucket is spent', async () => {
        mockAuthenticatedUser({ userId: 'user_fb' });
        recordBuckets('user:user_fb');
        const spy = vi.fn(async () => ({ success: true }));
        mockConvexMutation('feedback:submit', spy);
        expect((await feedback(makeJsonRequest(URL, valid))).status).toBe(429);
        expect(spy).not.toHaveBeenCalled();
      });

      it('counts an anonymous request per IP only', async () => {
        const buckets = recordBuckets();
        mockConvexMutation('feedback:submit', async () => ({ success: true }));
        expect((await feedback(makeJsonRequest(URL, valid))).status).toBe(200);
        expect(buckets).toHaveLength(1);
        expect(buckets[0].ip).not.toMatch(/^user:/);
      });
    });
  });

  describe('POST /api/unsubscribe', () => {
    const URL = 'http://localhost:3000/api/unsubscribe';

    it('is rate limited', async () => {
      rateLimitAllowed = false;
      const res = await unsubscribe(new NextRequest(`${URL}?token=abc`, { method: 'POST' }));
      expect(res.status).toBe(429);
    });

    it('maps a rejected token to 400', async () => {
      mockConvexMutation('newsletterEditions:validateAndUnsubscribe', async () => ({
        success: false,
        errorCode: 'expired',
        error: 'Este enlace ha expirado',
      }));
      const res = await unsubscribe(new NextRequest(`${URL}?token=abc`, { method: 'POST' }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'Este enlace ha expirado', code: 'expired' });
    });

    it('turns a Convex failure into a 500 without leaking the error', async () => {
      mockConvexMutation('newsletterEditions:validateAndUnsubscribe', async () => {
        throw new Error('internal detail');
      });
      const res = await unsubscribe(new NextRequest(`${URL}?token=abc`, { method: 'POST' }));
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain('internal detail');
    });
  });
});
