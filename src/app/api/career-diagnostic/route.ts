import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { getConvexClient } from '@/lib/convex-client';
import {
  ctaRouting,
  DIAGNOSTIC_FORMS,
  scoreDiagnostic,
  toWireCta,
  type DiagnosticResult,
} from '@/lib/career-diagnostic/engine';
import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';
import { parseDiagnosticSubmission } from '@/lib/career-diagnostic/submission';
import { api } from '../../../../convex/_generated/api';

const FIELD_ERRORS = new Set(['name', 'email', 'linkedinUrl']);

/**
 * The page scores in the browser and only reads `segment` (for analytics); the
 * rest is for tabs still on the bundle that rendered the server's result.
 * TODO(#304, remove after 2026-12-31): send only `segment`, drop `toWireCta`.
 */
type SubmitResult = Pick<DiagnosticResult, 'segment' | 'classification' | 'secondBrake' | 'salaryGap'>;

function visitorResult(formVersion: string, result: SubmitResult) {
  if (DIAGNOSTIC_FORMS[formVersion].kind === 'short') return { segment: result.segment };
  // The CTA plan, never the lead temperature: that stays in admin.
  const { segment, classification, secondBrake, salaryGap } = result;
  // Legacy `offer` on the wire for tabs on the previous bundle (#304).
  return { segment, cta: toWireCta(ctaRouting(classification)), secondBrake, salaryGap };
}

/**
 * Career diagnostic lead form (/diagnostico and /diagnostico/completo). Anonymous by design; the only
 * writer of the bridge-gated `careerDiagnosticLeads.submit`, so the IP rate
 * limit, field bounds and honeypot always apply. 404 until launch.
 */
async function handler(request: NextRequest) {
  const parsed = parseDiagnosticSubmission(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = parsed.error.issues.map((issue) => String(issue.path[0])).find((key) => FIELD_ERRORS.has(key));
    return NextResponse.json({ success: false, field }, { status: 400 });
  }
  const { website, ...lead } = parsed.data;

  // Honeypot: look successful so the bot moves on, but store nothing.
  if (website) {
    const result = scoreDiagnostic(DIAGNOSTIC_FORMS[lead.formVersion], lead.answers);
    return NextResponse.json({ success: true, ...(result ? visitorResult(lead.formVersion, result) : {}) });
  }

  try {
    const result = await getConvexClient().mutation(api.careerDiagnosticLeads.submit, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ...lead,
    });
    return NextResponse.json({ success: true, ...visitorResult(lead.formVersion, result) });
  } catch (error) {
    const data = (error as { data?: { code?: string } }).data;
    if (data?.code === 'EMAIL_REJECTED') {
      return NextResponse.json({ success: false, field: 'email' }, { status: 400 });
    }
    console.error('Career diagnostic submit failed:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

const rateLimited = withRateLimit(handler);

export async function POST(request: NextRequest) {
  if (!isCareerDiagnosticEnabled()) return NextResponse.json({ success: false }, { status: 404 });
  return rateLimited(request);
}
