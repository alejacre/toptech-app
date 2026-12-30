import { NextRequest, NextResponse } from 'next/server';
import { secretMatches } from '@/lib/server/secret-compare';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { api } from '../../../../../convex/_generated/api';

/** Constant-time comparison so the admin key is not exposed to timing attacks. */
function adminKeyMatches(provided: string | null): boolean {
  return secretMatches(provided, process.env.ADMIN_API_KEY);
}

const CLARITY_API_URL = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';

type Dimension = 'Browser' | 'Device' | 'Country/Region' | 'OS' | 'Source' | 'Medium' | 'Campaign' | 'Channel' | 'URL';

async function fetchClarity(request: NextRequest): Promise<Response> {
  const token = process.env.CLARITY_EXPORT_TOKEN;
  if (!token) {
    return NextResponse.json({ error: 'CLARITY_EXPORT_TOKEN not configured' }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const days = Math.min(Number(searchParams.get('days') || '3'), 3);
  const dimension1 = (searchParams.get('d1') || 'URL') as Dimension;
  const dimension2 = searchParams.get('d2') as Dimension | null;
  const dimension3 = searchParams.get('d3') as Dimension | null;

  const params = new URLSearchParams({ numOfDays: String(days), dimension1 });
  if (dimension2) params.set('dimension2', dimension2);
  if (dimension3) params.set('dimension3', dimension3);

  const res = await fetch(`${CLARITY_API_URL}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    next: { revalidate: 3600 },
  });

  if (!res.ok) {
    console.error('Clarity API error:', res.status, await res.text());
    return NextResponse.json({ error: 'Clarity API request failed' }, { status: res.status });
  }

  const data = await res.json();
  return NextResponse.json(data);
}

async function authedHandler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const user = await auth.convex.query(api.users.currentUser, {});
  if (!user?.isAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return fetchClarity(request);
}

// The session path is rate-limited per IP; the service-to-service path is not.
const rateLimitedSessionHandler = withRateLimit((request: NextRequest) => withAuth(authedHandler)(request));

export async function GET(request: NextRequest): Promise<Response> {
  if (adminKeyMatches(request.headers.get('x-admin-key'))) {
    return fetchClarity(request);
  }
  return rateLimitedSessionHandler(request);
}
