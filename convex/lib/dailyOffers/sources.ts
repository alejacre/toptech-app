import type { JobSource } from './ats';

/**
 * Employers whose public ATS boards feed the daily offers. Every board was
 * checked live (2026-10-21, extended 2026-10-22) for ads in Spain or open to Europe, and every provider's terms are reviewed in
 * docs/job-sources-research.md (`termsReviewReference`). Adding an employer is a
 * code change on purpose: the list is curated, never user-supplied.
 */
const REVIEWED = 'docs/job-sources-research.md#sources-table (2026-10-21)';

export interface CuratedSource extends JobSource {
  /** Where this provider's terms were reviewed; a source without one is never read. */
  termsReviewReference: string;
}

const curated = (sources: JobSource[]): CuratedSource[] =>
  sources.map((source) => ({ ...source, termsReviewReference: REVIEWED }));

export const JOB_SOURCES: readonly CuratedSource[] = curated([
  { provider: 'greenhouse', board: 'cabify', company: 'Cabify' },
  { provider: 'greenhouse', board: 'typeform', company: 'Typeform' },
  { provider: 'greenhouse', board: 'wallapop', company: 'Wallapop' },
  { provider: 'greenhouse', board: 'feverup', company: 'Fever' },
  { provider: 'greenhouse', board: 'ebury', company: 'Ebury' },
  { provider: 'greenhouse', board: 'n26', company: 'N26' },
  { provider: 'greenhouse', board: 'getyourguide', company: 'GetYourGuide' },
  { provider: 'greenhouse', board: 'celonis', company: 'Celonis' },
  { provider: 'greenhouse', board: 'adyen', company: 'Adyen' },
  { provider: 'greenhouse', board: 'sumup', company: 'SumUp' },
  { provider: 'lever', board: 'jobandtalent', company: 'Jobandtalent' },
  { provider: 'lever', board: 'lodgify', company: 'Lodgify' },
  { provider: 'lever', board: 'qonto', company: 'Qonto' },
  { provider: 'lever', board: 'contentsquare', company: 'Contentsquare' },
  { provider: 'ashby', board: 'docplanner', company: 'Docplanner' },
  { provider: 'ashby', board: 'amenitiz', company: 'Amenitiz' },
  { provider: 'ashby', board: 'abacum', company: 'Abacum' },
  { provider: 'ashby', board: 'preply', company: 'Preply' },
  { provider: 'ashby', board: 'alan', company: 'Alan' },
  { provider: 'ashby', board: 'mollie', company: 'Mollie' },
  // Big tech and scale-ups hiring in Spain or remote in Europe.
  { provider: 'greenhouse', board: 'stripe', company: 'Stripe' },
  { provider: 'greenhouse', board: 'airbnb', company: 'Airbnb' },
  { provider: 'greenhouse', board: 'datadog', company: 'Datadog' },
  { provider: 'greenhouse', board: 'elastic', company: 'Elastic' },
  { provider: 'greenhouse', board: 'mongodb', company: 'MongoDB' },
  { provider: 'greenhouse', board: 'databricks', company: 'Databricks' },
  { provider: 'greenhouse', board: 'gitlab', company: 'GitLab' },
  { provider: 'greenhouse', board: 'grafanalabs', company: 'Grafana Labs' },
  { provider: 'greenhouse', board: 'twilio', company: 'Twilio' },
  { provider: 'greenhouse', board: 'scopely', company: 'Scopely' },
  { provider: 'greenhouse', board: 'monzo', company: 'Monzo' },
  { provider: 'greenhouse', board: 'bitpanda', company: 'Bitpanda' },
  { provider: 'ashby', board: 'perk', company: 'Perk (TravelPerk)' },
  { provider: 'ashby', board: 'linear', company: 'Linear' },
  { provider: 'ashby', board: 'supabase', company: 'Supabase' },
  { provider: 'ashby', board: 'pleo', company: 'Pleo' },
  { provider: 'ashby', board: 'satispay', company: 'Satispay' },
  { provider: 'ashby', board: 'backmarket', company: 'Back Market' },
  // AI companies.
  { provider: 'ashby', board: 'elevenlabs', company: 'ElevenLabs' },
  { provider: 'ashby', board: 'synthesia', company: 'Synthesia' },
  { provider: 'ashby', board: 'cohere', company: 'Cohere' },
  { provider: 'greenhouse', board: 'helsing', company: 'Helsing' },
]);

/**
 * The sources read today: reviewed ones, minus any switched off without a
 * deploy through `DAILY_OFFERS_DISABLED_SOURCES` (comma-separated
 * `provider/board`, e.g. `lever/qonto`).
 */
export function activeSources(env: Record<string, string | undefined> = process.env): CuratedSource[] {
  const disabled = new Set(
    (env.DAILY_OFFERS_DISABLED_SOURCES ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
  return JOB_SOURCES.filter(
    (source) =>
      source.termsReviewReference.trim() !== '' && !disabled.has(`${source.provider}/${source.board}`.toLowerCase()),
  );
}
