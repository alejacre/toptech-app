// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: (req: NextRequest) => Promise<Response>) => handler,
}));

// `./helpers` installs the boundary mock for `@/lib/convex-client`; route the
// lead mutation through it so the assertions see the bridge payload.
const submitLeadMock = vi.fn(async (_args: unknown) => 'lead_123');

/** The JSON body of each email posted to Resend's API; returns the response Resend gives. */
const sendMock = vi.fn((_body: Record<string, string>) => Response.json({ id: 'email_123' }));
const resendFetch = vi.fn(async (_url: string, init: RequestInit) => sendMock(JSON.parse(init.body as string)));

import { POST } from '@/app/api/enterprise-lead/route';

const URL = 'http://localhost:3000/api/enterprise-lead';
const validBody = {
  companyName: 'Acme Corp',
  contactName: 'John Doe',
  email: 'john@example.com',
  teamSize: '50-100',
};

const makeReq = (body: unknown) => makeJsonRequest(URL, body);

describe('POST /api/enterprise-lead', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    mockConvexMutation('enterpriseLeads:submit', submitLeadMock);
    vi.stubEnv('RESEND_API_KEY', 'test_key');
    vi.stubGlobal('fetch', resendFetch);
    restore = silenceConsoleError();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    restore();
  });

  it('returns 400 for missing required fields', async () => {
    const res = await POST(makeReq({ companyName: 'Acme' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid email', async () => {
    const res = await POST(makeReq({ ...validBody, email: 'not-an-email' }));
    expect(res.status).toBe(400);
  });

  it('persists the lead through the server bridge, then notifies', async () => {
    const res = await POST(makeReq(validBody));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(submitLeadMock).toHaveBeenCalledTimes(1);
    expect(submitLeadMock.mock.calls[0][0]).toMatchObject({ companyName: 'Acme Corp', email: 'john@example.com' });
    expect(submitLeadMock.mock.calls[0][0]).toHaveProperty('bridgeSecret');
    expect(resendFetch).toHaveBeenCalledTimes(1);
    expect(resendFetch.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    expect(sendMock.mock.calls[0][0]).toMatchObject({
      from: 'TOPTECH <admin@toptech.es>',
      to: 'admin@toptech.es',
      subject: 'Nuevo lead de empresa: Acme Corp (John Doe)',
      text: expect.stringContaining('Email: john@example.com'),
    });
  });

  it('escapes what the visitor typed in the notice', async () => {
    const res = await POST(makeReq({ ...validBody, companyName: '<b>Acme</b>', message: 'Hi & <script>' }));
    expect(res.status).toBe(200);
    const { html } = sendMock.mock.calls[0][0];
    expect(html).toContain('&lt;b&gt;Acme&lt;/b&gt;');
    expect(html).toContain('Hi &amp; &lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('still succeeds when the notice cannot be sent (the lead is saved)', async () => {
    sendMock.mockReturnValueOnce(Response.json({ statusCode: 500, message: 'down' }, { status: 500 }));
    const res = await POST(makeReq(validBody));
    expect(res.status).toBe(200);
    expect(submitLeadMock).toHaveBeenCalledTimes(1);
  });

  it('rejects over-long fields before touching Convex', async () => {
    const res = await POST(makeReq({ ...validBody, companyName: 'x'.repeat(201) }));
    expect(res.status).toBe(400);
    expect(submitLeadMock).not.toHaveBeenCalled();
  });

  it('returns 500 when the lead cannot be persisted', async () => {
    submitLeadMock.mockRejectedValueOnce(new Error('convex down'));
    const res = await POST(makeReq(validBody));
    expect(res.status).toBe(500);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('returns success with optional message', async () => {
    const res = await POST(makeReq({ ...validBody, message: 'Interested in enterprise plan' }));
    expect(res.status).toBe(200);
  });
});
