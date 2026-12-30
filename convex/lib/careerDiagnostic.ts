/**
 * Server helpers of the career diagnostic: Convex validators, the report
 * email gate and its template. Pure, so tests render the email outside
 * Convex. Every user value is escaped.
 */
import { v } from 'convex/values';
import { EMAIL_COLORS, EMAIL_FONTS } from '../../src/emails/constants';
import { bodyContext, formatSalaryGap, getDiagnosticCopy } from '../../src/lib/career-diagnostic/copy';
import {
  SEGMENT_TOOL,
  type DiagnosticAnswer,
  type SecondBrake,
  type Segment,
} from '../../src/lib/career-diagnostic/engine';
import { proPlanHref, type DiagnosticOrigin } from '../../src/lib/career-diagnostic/origin';
import { escapeHtml } from './html';
import { paragraph } from './jobSearchEmailTemplates';

export const careerDiagnosticSegmentValidator = v.union(
  v.literal('A'),
  v.literal('B'),
  v.literal('C'),
  v.literal('D'),
  v.literal('E'),
  v.literal('M'),
);
export const careerDiagnosticClassificationValidator = v.union(v.literal('hot'), v.literal('warm'), v.literal('cold'));
export const careerDiagnosticNextStepValidator = v.union(
  v.literal('cvRoast'),
  v.literal('mockInterview'),
  v.literal('salaryRadar'),
  v.literal('resources'),
);
export const careerDiagnosticSecondBrakeValidator = v.union(v.literal('money'), v.literal('english'));
export const careerDiagnosticLeadStatusValidator = v.union(
  v.literal('new'),
  v.literal('contacted'),
  v.literal('won'),
  v.literal('lost'),
);
export const careerDiagnosticAnswersValidator = v.array(v.object({ questionId: v.string(), optionId: v.string() }));
export const careerDiagnosticOriginValidator = v.object({
  utm_source: v.optional(v.string()),
  utm_medium: v.optional(v.string()),
  utm_campaign: v.optional(v.string()),
  utm_content: v.optional(v.string()),
  utm_term: v.optional(v.string()),
  referrer: v.optional(v.string()),
  landingPath: v.optional(v.string()),
});

type Env = Record<string, string | undefined>;

/**
 * Fails closed: `CAREER_DIAGNOSTIC_EMAILS_ENABLED` must be the exact string
 * `true`; `CAREER_DIAGNOSTIC_EMAILS_ALLOWLIST` (optional, comma-separated)
 * limits recipients, e.g. to testers on the dev deployment.
 */
export function canSendCareerDiagnosticEmail(email: string, env: Env = process.env): boolean {
  if (env.CAREER_DIAGNOSTIC_EMAILS_ENABLED !== 'true') return false;
  const raw = env.CAREER_DIAGNOSTIC_EMAILS_ALLOWLIST?.trim();
  if (!raw) return true;
  const allowlist = new Set(raw.split(',').map((entry) => entry.trim().toLowerCase()));
  return allowlist.has(email.trim().toLowerCase());
}

export interface CareerDiagnosticEmailInput {
  locale: string;
  segment: Segment;
  answers: readonly DiagnosticAnswer[];
  secondBrake?: SecondBrake;
  salaryGap?: number;
  origin: DiagnosticOrigin;
  appUrl: string;
}

function localeUrl(appUrl: string, locale: string, path: string): string {
  const prefix = locale === 'en' || locale === 'fr' || locale === 'it' ? `/${locale}` : '';
  return `${appUrl}${prefix}${path}`;
}

export function renderCareerDiagnosticEmail(input: CareerDiagnosticEmailInput) {
  const copy = getDiagnosticCopy(input.locale);
  const segment = copy.segments[input.segment];
  const tool = copy.tools[SEGMENT_TOOL[input.segment]];
  const body = segment.body(bodyContext(copy, input.answers, input.salaryGap));
  const secondBrake = input.secondBrake
    ? copy.secondBrakes[input.secondBrake].text(input.salaryGap ? formatSalaryGap(input.salaryGap) : undefined)
    : undefined;
  const proUrl = localeUrl(input.appUrl, input.locale, proPlanHref(input.origin));
  const toolUrl = localeUrl(input.appUrl, input.locale, tool.href);
  const subject = copy.email.subject(segment.name);
  const rootCause = `${copy.result.rootCauseLabel}: ${segment.rootCause}`;

  const actionsHtml = segment.actions
    .map((action) => `<li style="margin: 0 0 8px 0;">${escapeHtml(action)}</li>`)
    .join('');
  const offerHtml = `${paragraph(copy.result.ctaBody)}
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin: 16px 0 0 0;"><tr><td style="background-color: ${EMAIL_COLORS.accent}; border-radius: 8px;"><a href="${escapeHtml(proUrl)}" style="display: inline-block; padding: 14px 24px; font-size: 16px; font-weight: 700; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.accentForeground}; text-decoration: none;">${escapeHtml(copy.result.cta)}</a></td></tr></table>
          <p style="margin: 16px 0 0 0; font-size: 15px;"><a href="${escapeHtml(toolUrl)}" style="color: ${EMAIL_COLORS.accentText}; text-decoration: underline;">${escapeHtml(copy.email.toolCta(tool.name))}</a></p>`;
  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(input.locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="background-color: ${EMAIL_COLORS.background}; margin: 0; padding: 0; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.text};">
  <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background-color: ${EMAIL_COLORS.background};">
    <tr><td align="center" style="padding: 32px 16px;">
      <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="max-width: 560px;">
        <tr><td style="padding-bottom: 20px; font-size: 20px; font-weight: 700;">TŌPTĒCH</td></tr>
        <tr><td style="background-color: ${EMAIL_COLORS.card}; border: 1px solid ${EMAIL_COLORS.border}; border-radius: 12px; padding: 28px;">
          ${paragraph(copy.email.greeting)}
          ${paragraph(copy.email.intro)}
          <p style="margin: 0 0 8px 0; font-size: 17px; font-weight: 700; line-height: 1.4;">${escapeHtml(segment.hook)}</p>
          <p style="margin: 0 0 12px 0; font-size: 22px; font-weight: 700; line-height: 1.3;">${escapeHtml(rootCause)}</p>
          ${paragraph(body)}
          <p style="margin: 16px 0 8px 0; font-size: 15px; font-weight: 700;">${escapeHtml(copy.result.actionsTitle)}</p>
          <ol style="margin: 0 0 12px 0; padding-left: 20px; font-size: 15px; line-height: 1.6;">${actionsHtml}</ol>
          ${secondBrake ? paragraph(secondBrake) : ''}
          ${offerHtml}
        </td></tr>
        <tr><td style="padding: 20px 4px 0 4px; font-size: 12px; line-height: 1.6; color: ${EMAIL_COLORS.muted};">
          ${escapeHtml(copy.email.footer)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    copy.email.greeting,
    copy.email.intro,
    segment.hook,
    rootCause,
    body,
    copy.result.actionsTitle,
    ...segment.actions.map((action, index) => `${index + 1}. ${action}`),
    ...(secondBrake ? [secondBrake] : []),
    `${copy.result.cta}: ${proUrl}`,
    `${copy.email.toolCta(tool.name)}: ${toolUrl}`,
    copy.email.footer,
  ].join('\n\n');

  return { subject, html, text };
}
