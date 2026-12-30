import { v, type Infer } from 'convex/values';
import { escapeHtml } from './html';

/**
 * Plain campaign editions (`newsletterEditions.kind: 'plain'`): an email that
 * reads like a personal message from Laura. Subject, optional preheader and a
 * plain-text body with paragraphs and links; no logo, header or cards. Pure
 * functions, so the send action, the admin preview and the tests render the
 * exact same bytes..
 */

/**
 * Sender addresses a plain edition may use. All are on the toptech.es domain
 * verified in Resend; a new one is added here (and in Resend) on purpose,
 * never typed per edition.
 */
export const CAMPAIGN_SENDER_ADDRESSES = ['laura@toptech.es', 'newsletter@toptech.es'] as const;
export type CampaignSenderAddress = (typeof CAMPAIGN_SENDER_ADDRESSES)[number];

const senderAddressValidator = v.union(v.literal('laura@toptech.es'), v.literal('newsletter@toptech.es'));

export const plainSenderValidator = v.object({
  fromName: v.string(),
  fromAddress: senderAddressValidator,
  replyTo: senderAddressValidator,
});
export type PlainSender = Infer<typeof plainSenderValidator>;

export const DEFAULT_PLAIN_SENDER: PlainSender = {
  fromName: 'Laura · TŌPTĒCH',
  fromAddress: 'laura@toptech.es',
  replyTo: 'laura@toptech.es',
};

/** Diagnostic segments and second brakes, as in convex/lib/careerDiagnostic.ts (kept here: this file is client-safe). */
export const profileSegmentValidator = v.union(
  v.literal('A'),
  v.literal('B'),
  v.literal('C'),
  v.literal('D'),
  v.literal('E'),
  v.literal('M'),
);
export const secondBrakeValidator = v.union(v.literal('money'), v.literal('english'));
export type ProfileSegment = Infer<typeof profileSegmentValidator>;
export type SecondBrake = Infer<typeof secondBrakeValidator>;

/**
 * A paragraph shown right after the greeting only to recipients whose
 * diagnostic segment is in `segments` or whose second brake (from their
 * confirmed diagnostic) is in `secondBrakes`. Resolved per recipient when its
 * delivery token is minted (`showExtraLine`), so a retry sends the same bytes.
 */
export const extraLineValidator = v.object({
  text: v.string(),
  segments: v.array(profileSegmentValidator),
  secondBrakes: v.optional(v.array(secondBrakeValidator)),
});
export type ExtraLine = Infer<typeof extraLineValidator>;

/**
 * The email's one image: `src` hosted under `https://www.toptech.es/`, linked
 * to `href`, which must be a link of the body (one link per email). Placed
 * right before the first paragraph with that link.
 */
export const plainImageValidator = v.object({
  src: v.string(),
  href: v.string(),
  alt: v.string(),
  /** Pixels, 100-520; default 520 (the email column). */
  width: v.optional(v.number()),
});
export type PlainImage = Infer<typeof plainImageValidator>;

export const plainContentValidator = v.object({
  subject: v.string(),
  preheader: v.optional(v.string()),
  body: v.string(),
  /** Absent = `DEFAULT_PLAIN_SENDER`. */
  sender: v.optional(plainSenderValidator),
  extraLine: v.optional(extraLineValidator),
  image: v.optional(plainImageValidator),
});
export type PlainContent = Infer<typeof plainContentValidator>;

export const PLAIN_LIMITS = {
  subject: 150,
  preheader: 150,
  body: 10_000,
  fromName: 60,
  extraLine: 300,
  imageAlt: 200,
  imageUrl: 500,
  /** The 560 px column minus its 20 px padding each side: the widest an image fits. */
  imageWidth: 520,
} as const;

/** Longest URL a body may show as its own text (a bare link): longer ones overflow a phone screen. */
const BARE_URL_MAX = 40;

/** Where a thumbnail may be hosted: the site's own static files. */
export const IMAGE_ORIGIN = 'https://www.toptech.es/';

/** Who sees an edition's extra line: a listed segment or a listed second brake. */
export function extraLineApplies(
  line: ExtraLine,
  profile: { segment?: ProfileSegment; secondBrake?: SecondBrake },
): boolean {
  if (profile.segment && line.segments.includes(profile.segment)) return true;
  return Boolean(profile.secondBrake && line.secondBrakes?.includes(profile.secondBrake));
}

function validateExtraLine(line: ExtraLine): void {
  const text = line.text.trim();
  const paragraphs = parseBody(line.text);
  if (
    !text ||
    text.length > PLAIN_LIMITS.extraLine ||
    paragraphs.length !== 1 ||
    paragraphs[0].some((segment) => segment.kind !== 'text') ||
    /https?:\/\/|\]\(/i.test(text)
  ) {
    throw new Error(`La línea extra es un solo párrafo de texto, sin enlaces (máx. ${PLAIN_LIMITS.extraLine})`);
  }
  if (line.segments.length === 0 && !line.secondBrakes?.length) {
    throw new Error('La línea extra necesita al menos un perfil o un segundo freno');
  }
}

/** An absolute https URL with no quotes, spaces or placeholder (it lands in an HTML attribute). */
function isSafeHttpsUrl(url: string): boolean {
  if (url.length > PLAIN_LIMITS.imageUrl || /[\s"'<>`]/.test(url) || url.includes(NAME_PLACEHOLDER)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function validateImage(image: PlainImage, body: string): void {
  if (
    !isSafeHttpsUrl(image.src) ||
    !image.src.startsWith(IMAGE_ORIGIN) ||
    new URL(image.src).origin !== IMAGE_ORIGIN.slice(0, -1)
  ) {
    throw new Error(`La imagen debe estar en ${IMAGE_ORIGIN}`);
  }
  if (!isSafeHttpsUrl(image.href)) throw new Error('El enlace de la imagen debe ser https');
  const alt = image.alt.trim();
  if (!alt || alt.length > PLAIN_LIMITS.imageAlt || /[\r\n]/.test(image.alt) || /\{[^}]*\}/.test(image.alt)) {
    throw new Error(
      `El texto alternativo de la imagen es obligatorio, una línea sin {marcadores} (máx. ${PLAIN_LIMITS.imageAlt})`,
    );
  }
  if (
    image.width !== undefined &&
    (!Number.isInteger(image.width) || image.width < 100 || image.width > PLAIN_LIMITS.imageWidth)
  ) {
    throw new Error(`El ancho de la imagen va de 100 a ${PLAIN_LIMITS.imageWidth} px`);
  }
  const linked = parseBody(body).some((segments) =>
    segments.some((segment) => segment.kind === 'link' && segment.url === image.href),
  );
  if (!linked) throw new Error('La imagen debe apuntar al mismo enlace del cuerpo (un solo enlace por email)');
}

export const NAME_PLACEHOLDER = '{nombre}';

/** Validate a plain edition before it is stored; throws a message for the admin. */
export function validatePlainContent(content: PlainContent): void {
  const subject = content.subject.trim();
  if (!subject) throw new Error('El asunto es obligatorio');
  if (subject.length > PLAIN_LIMITS.subject)
    throw new Error(`El asunto no puede superar ${PLAIN_LIMITS.subject} caracteres`);
  if (/[\r\n]/.test(content.subject)) throw new Error('El asunto no puede tener saltos de línea');
  if (!personalize(subject, '').trim())
    throw new Error('El asunto queda vacío sin nombre: añade texto además de {nombre}');
  if (content.preheader !== undefined) {
    if (content.preheader.length > PLAIN_LIMITS.preheader)
      throw new Error(`El preheader no puede superar ${PLAIN_LIMITS.preheader} caracteres`);
    if (/[\r\n]/.test(content.preheader)) throw new Error('El preheader no puede tener saltos de línea');
  }
  if (!content.body.trim()) throw new Error('El cuerpo es obligatorio');
  if (content.body.length > PLAIN_LIMITS.body)
    throw new Error(`El cuerpo no puede superar ${PLAIN_LIMITS.body} caracteres`);
  for (const segment of parseBody(content.body).flat()) {
    if (segment.kind !== 'link') continue;
    if (!isAllowedLink(segment.url))
      throw new Error(`Enlace no válido (solo https o rutas /): ${segment.url.slice(0, 80)}`);
    // A label that reads as a web address but is not the link itself looks like phishing.
    if (segment.label !== segment.url && (segment.label.includes('://') || /^\s*www\./i.test(segment.label))) {
      throw new Error(
        'Un texto de enlace que parece una URL (con :// o www.) debe ser el propio enlace: usa un texto normal',
      );
    }
    // A bare URL is its own visible text, and a long one never wraps: it widens
    // the email past a phone screen. Checked on save only, never at send.
    if (segment.label === segment.url && segment.url.length > BARE_URL_MAX) {
      throw new Error('Escribe los enlaces largos como [texto](url): una URL larga no cabe en el móvil');
    }
  }
  if (content.extraLine) validateExtraLine(content.extraLine);
  if (content.image) validateImage(content.image, content.body);
  if (content.sender) {
    const name = content.sender.fromName.trim();
    if (!name || name.length > PLAIN_LIMITS.fromName || /[<>"\r\n@,;]/.test(name)) {
      throw new Error('Nombre del remitente no válido');
    }
    if (!(CAMPAIGN_SENDER_ADDRESSES as readonly string[]).includes(content.sender.fromAddress)) {
      throw new Error('Remitente no permitido');
    }
    if (!(CAMPAIGN_SENDER_ADDRESSES as readonly string[]).includes(content.sender.replyTo)) {
      throw new Error('Reply-To no permitido');
    }
  }
}

/** https, or app-relative (`/diagnostico`), never with the name placeholder or spaces. */
function isAllowedLink(url: string): boolean {
  if (url.includes(NAME_PLACEHOLDER) || /\s/.test(url)) return false;
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The first name to greet with, from a stored full name: its first word,
 * letters only (a diagnostic name is typed on a public form, so anything
 * else is dropped), capitalised when typed all lowercase. Empty when unusable.
 */
export function firstNameOf(fullName: string | undefined | null): string {
  const first = (fullName ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[\p{L}\p{M}'’-]{1,40}$/u.test(first)) return '';
  return first === first.toLowerCase() ? first.charAt(0).toUpperCase() + first.slice(1) : first;
}

/**
 * Replace `{nombre}`. Without a name the greeting stays natural:
 * "Hola, {nombre}:" → "Hola:", "{nombre}, mira" → "mira".
 */
export function personalize(text: string, firstName: string): string {
  if (firstName) return text.split(NAME_PLACEHOLDER).join(firstName);
  return text
    .replace(/[ \t]*,[ \t]*\{nombre\}/g, '')
    .replace(/\{nombre\}[ \t]*,[ \t]*/g, '')
    .replace(/[ \t]*\{nombre\}/g, '');
}

type Segment = { kind: 'text'; text: string } | { kind: 'link'; label: string; url: string };

const LINK_PATTERN = /\[([^\]\n]{1,200})\]\(([^)\s]+)\)|(https:\/\/[^\s<>"]+)/g;

/** Paragraphs (blank-line separated) of text and links (`[label](url)` or a bare https URL). */
function parseBody(body: string): Segment[][] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      const segments: Segment[] = [];
      let last = 0;
      for (const match of paragraph.matchAll(LINK_PATTERN)) {
        const index = match.index ?? 0;
        let url = match[2] ?? match[3];
        let trailing = '';
        if (match[3]) {
          // A bare URL ending a sentence: the final punctuation is not part of it.
          const cut = /[.,;:!?)]+$/.exec(url);
          if (cut) {
            trailing = cut[0];
            url = url.slice(0, -trailing.length);
          }
        }
        if (index > last) segments.push({ kind: 'text', text: paragraph.slice(last, index) });
        segments.push({ kind: 'link', label: match[1] ?? url, url });
        if (trailing) segments.push({ kind: 'text', text: trailing });
        last = index + match[0].length;
      }
      if (last < paragraph.length) segments.push({ kind: 'text', text: paragraph.slice(last) });
      return segments;
    });
}

export interface PlainRecipient {
  firstName: string;
  unsubscribeUrl: string;
  /** Whether this recipient gets the edition's extra line (fixed on the delivery token). */
  showExtraLine?: boolean;
}

export interface RenderedPlainEmail {
  from: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
}

const STYLE = {
  body: "margin: 0; padding: 0; background-color: #ffffff; color: #1f1f1f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;",
  paragraph: 'margin: 0 0 16px 0; font-size: 16px; line-height: 1.6;',
  link: 'color: #1a56db; text-decoration: underline;',
  imageParagraph: 'margin: 0 0 16px 0;',
  footer: 'margin: 32px 0 0 0; font-size: 12px; line-height: 1.5; color: #6b6b6b;',
};

/**
 * One recipient's email. Links that start with `/` get the app origin; every
 * URL is kept as typed (query strings and UTM parameters included) and only
 * HTML-escaped, so `&utm_campaign=` reaches the reader unchanged.
 */
export function renderPlainEmail(
  content: PlainContent,
  recipient: PlainRecipient,
  homeUrl: string,
): RenderedPlainEmail {
  const sender = content.sender ?? DEFAULT_PLAIN_SENDER;
  const absolute = (url: string) => (url.startsWith('/') ? `${homeUrl}${url}` : url);
  const paragraphs = parseBody(content.body);
  const textOf = (text: string) => personalize(text, recipient.firstName);

  // Blocks in order: body paragraphs, the extra line after the greeting (when
  // shown) and the thumbnail before the paragraph with its link. Without
  // either, the bytes are exactly those of an edition without the fields.
  type Block = { kind: 'paragraph'; segments: Segment[] } | { kind: 'image'; image: PlainImage };
  const blocks: Block[] = paragraphs.map((segments) => ({ kind: 'paragraph', segments }));
  if (content.extraLine && recipient.showExtraLine && blocks.length > 0) {
    blocks.splice(1, 0, { kind: 'paragraph', segments: [{ kind: 'text', text: content.extraLine.text.trim() }] });
  }
  const image = content.image;
  if (image) {
    const at = blocks.findIndex(
      (block) =>
        block.kind === 'paragraph' &&
        block.segments.some((segment) => segment.kind === 'link' && segment.url === image.href),
    );
    if (at >= 0) blocks.splice(at, 0, { kind: 'image', image });
  }

  const htmlParagraphs = blocks
    .map((block) => {
      if (block.kind === 'image') {
        const { src, href, alt, width } = block.image;
        const pixels = width ?? PLAIN_LIMITS.imageWidth;
        return `<p style="${STYLE.imageParagraph}"><a href="${escapeHtml(href)}" style="text-decoration: none;"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt.trim())}" width="${pixels}" style="display: block; width: 100%; max-width: ${pixels}px; height: auto; border: 0;"></a></p>`;
      }
      const inner = block.segments
        .map((segment) =>
          segment.kind === 'text'
            ? escapeHtml(textOf(segment.text)).replace(/\n/g, '<br>')
            : `<a href="${escapeHtml(absolute(segment.url))}" style="${STYLE.link}">${escapeHtml(textOf(segment.label))}</a>`,
        )
        .join('');
      return `<p style="${STYLE.paragraph}">${inner}</p>`;
    })
    .join('\n');

  const textParagraphs = blocks
    .map((block) =>
      block.kind === 'image'
        ? `${block.image.alt.trim()} (${block.image.href})`
        : block.segments
            .map((segment) => {
              if (segment.kind === 'text') return textOf(segment.text);
              const url = absolute(segment.url);
              const label = textOf(segment.label);
              return label === segment.url ? url : `${label} (${url})`;
            })
            .join(''),
    )
    .join('\n\n');

  const preheader = content.preheader ? textOf(content.preheader) : '';
  const preheaderHtml = preheader
    ? `<div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${escapeHtml(preheader)}</div>`
    : '';
  const subject = textOf(content.subject.trim());
  const footerText = 'Recibes este email porque te suscribiste a la newsletter de TŌPTĒCH.';

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(subject)}</title>
</head>
<body style="${STYLE.body}">
${preheaderHtml}
<div style="max-width: 560px; padding: 24px 20px;">
${htmlParagraphs}
<p style="${STYLE.footer}">${escapeHtml(footerText)} <a href="${escapeHtml(recipient.unsubscribeUrl)}" style="color: #6b6b6b; text-decoration: underline;">Darme de baja</a></p>
</div>
</body>
</html>`;

  const text = `${textParagraphs}\n\n--\n${footerText}\nDarme de baja: ${recipient.unsubscribeUrl}\n`;

  return { from: `${sender.fromName} <${sender.fromAddress}>`, replyTo: sender.replyTo, subject, html, text };
}
