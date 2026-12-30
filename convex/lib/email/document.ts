/**
 * The HTML shell every TŌPTĒCH email shares: light colour scheme, brand
 * line, one card, an optional footer line. Email clients read inline styles
 * and tables only. Arguments named `html` are inserted as is (escape user
 * values with `escapeHtml`); text arguments are escaped here. Keep it free of
 * `@/` aliases: Convex bundles it, and the Next.js routes use it too.
 */
import { EMAIL_COLORS, EMAIL_FONTS } from '../../../src/emails/constants';
import { escapeHtml } from '../html';

export function emailDocument(input: { lang: string; bodyHtml: string; footerHtml?: string }): string {
  const footer = input.footerHtml
    ? `<tr><td align="center" style="padding-top:20px;font-size:12px;line-height:1.5;color:${EMAIL_COLORS.muted};">${input.footerHtml}</td></tr>`
    : '';
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(input.lang)}">`,
    '<head><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head>',
    `<body style="margin:0;padding:0;background:${EMAIL_COLORS.background};font-family:${EMAIL_FONTS.body};color:${EMAIL_COLORS.text};">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${EMAIL_COLORS.background};">`,
    '<tr><td align="center" style="padding:32px 16px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">',
    '<tr><td align="center" style="padding-bottom:24px;font-size:26px;font-weight:700;">TŌPTĒCH</td></tr>',
    `<tr><td style="background:${EMAIL_COLORS.card};border:1px solid ${EMAIL_COLORS.border};border-radius:16px;padding:32px;">${input.bodyHtml}</td></tr>`,
    footer,
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

export function emailHeading(text: string): string {
  return `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;">${escapeHtml(text)}</h1>`;
}

/**
 * A paragraph of body copy. `margin` is the CSS shorthand (default: 16px
 * below); `muted` is for secondary lines; `size` in px (default 16).
 */
export function emailParagraph(
  html: string,
  options: { margin?: string; size?: number; muted?: boolean } = {},
): string {
  const { margin = '0 0 16px', size = 16, muted = false } = options;
  const color = muted ? `color:${EMAIL_COLORS.muted};` : '';
  return `<p style="margin:${margin};font-size:${size}px;line-height:1.6;${color}">${html}</p>`;
}

export function emailButton(href: string, label: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border-radius:8px;background:${EMAIL_COLORS.accent};"><a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 20px;color:${EMAIL_COLORS.accentForeground};text-decoration:none;font-size:15px;font-weight:700;">${escapeHtml(label)}</a></td></tr></table>`;
}
