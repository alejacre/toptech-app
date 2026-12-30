// @vitest-environment node
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getClientIp } from '@/lib/server/client-ip';

describe('getClientIp', () => {
  function makeReq(headers: Record<string, string>): NextRequest {
    return new NextRequest('http://localhost', { headers });
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('on Vercel (production and previews)', () => {
    beforeEach(() => {
      vi.stubEnv('VERCEL', '1');
    });

    it('uses the first x-vercel-forwarded-for entry', () => {
      expect(getClientIp(makeReq({ 'x-vercel-forwarded-for': '9.8.7.6, 1.1.1.1' }))).toBe('9.8.7.6');
    });

    it('ignores client-supplied x-forwarded-for and x-real-ip', () => {
      expect(getClientIp(makeReq({ 'x-forwarded-for': '1.2.3.4', 'x-real-ip': '10.0.0.1' }))).toBe('unknown');
      expect(getClientIp(makeReq({ 'x-vercel-forwarded-for': '9.8.7.6', 'x-forwarded-for': '1.2.3.4' }))).toBe(
        '9.8.7.6',
      );
    });

    it('groups an IPv6 client by its /64 so one host cannot rotate buckets', () => {
      expect(getClientIp(makeReq({ 'x-vercel-forwarded-for': '2001:db8:abcd:12:1:2:3:4' }))).toBe(
        '2001:db8:abcd:12::/64',
      );
      expect(getClientIp(makeReq({ 'x-vercel-forwarded-for': '2001:db8:abcd:12:ffff::9' }))).toBe(
        '2001:db8:abcd:12::/64',
      );
      expect(getClientIp(makeReq({ 'x-vercel-forwarded-for': '2001:db8::1' }))).toBe('2001:db8:0:0::/64');
    });
  });

  describe('off Vercel (local dev, tests)', () => {
    beforeEach(() => {
      vi.stubEnv('VERCEL', '');
    });

    it('falls back to x-forwarded-for, then x-real-ip', () => {
      expect(getClientIp(makeReq({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4');
      expect(getClientIp(makeReq({ 'x-real-ip': '10.0.0.1' }))).toBe('10.0.0.1');
    });

    it('returns unknown when no IP headers are present', () => {
      expect(getClientIp(makeReq({}))).toBe('unknown');
    });
  });
});
