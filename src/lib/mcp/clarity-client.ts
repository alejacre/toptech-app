const CLARITY_API_URL = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';

export type ClarityDimension =
  'Browser' | 'Device' | 'Country/Region' | 'OS' | 'Source' | 'Medium' | 'Campaign' | 'Channel' | 'URL';

export interface ClarityQuery {
  days?: number;
  dimension1?: ClarityDimension;
  dimension2?: ClarityDimension;
  dimension3?: ClarityDimension;
}

/**
 * Fetch Microsoft Clarity live-insights export. Mirrors the contract in
 * src/app/api/admin/clarity/route.ts: Clarity caps lookback at 3 days and
 * accepts up to three dimensions. Throws with the upstream status on failure.
 */
export async function fetchClarity(query: ClarityQuery): Promise<unknown> {
  const token = process.env.CLARITY_EXPORT_TOKEN;
  if (!token) {
    throw new Error('CLARITY_EXPORT_TOKEN is not configured');
  }

  const days = Math.min(Math.max(1, query.days ?? 3), 3);
  const params = new URLSearchParams({
    numOfDays: String(days),
    dimension1: query.dimension1 ?? 'URL',
  });
  if (query.dimension2) params.set('dimension2', query.dimension2);
  if (query.dimension3) params.set('dimension3', query.dimension3);

  const res = await fetch(`${CLARITY_API_URL}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Clarity API request failed (${res.status}): ${body.slice(0, 500)}`);
  }

  return res.json();
}
