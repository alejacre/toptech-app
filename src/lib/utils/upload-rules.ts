// No imports: Convex bundles this module (convex/lib/uploadGuards.ts) and
// resolves no `@/` aliases. Plain data, so the browser check and the server
// guard read the same types and sizes.

/**
 * Which files an upload accepts. A file's format comes from its extension when
 * the rule lists one, else from its MIME type; an empty `extensions` means the
 * MIME type alone decides (images pasted from the clipboard have made-up names).
 */
export interface FileRule<F extends string = string> {
  /** Lower-case extension without the dot → format. */
  extensions: Readonly<Record<string, F>>;
  /** Lower-case MIME type without parameters → format. */
  mimeTypes: Readonly<Record<string, F>>;
  maxBytes: number;
}

const MB = 1024 * 1024;

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A CV to read (CV Roast, Mi CV import): PDF or DOCX up to 5 MB. */
export const CV_FILE_RULE: FileRule<'pdf' | 'docx'> = {
  extensions: { pdf: 'pdf', docx: 'docx' },
  mimeTypes: { [PDF_MIME]: 'pdf', [DOCX_MIME]: 'docx' },
  maxBytes: 5 * MB,
};

/** "Mi material": the CV formats plus Markdown and plain text, up to 5 MB. */
export const MATERIAL_FILE_RULE: FileRule<'pdf' | 'docx' | 'md' | 'txt'> = {
  extensions: { pdf: 'pdf', docx: 'docx', md: 'md', markdown: 'md', txt: 'txt' },
  mimeTypes: { [PDF_MIME]: 'pdf', [DOCX_MIME]: 'docx', 'text/markdown': 'md', 'text/plain': 'txt' },
  maxBytes: 5 * MB,
};

/** A LinkedIn profile exported as PDF (Brand Boost). */
export const LINKEDIN_PDF_RULE: FileRule<'pdf'> = {
  extensions: { pdf: 'pdf' },
  mimeTypes: { [PDF_MIME]: 'pdf' },
  maxBytes: 5 * MB,
};

/** The raster formats the vision models read; SVG can carry script and is never accepted. */
const VISION_IMAGE_TYPES = {
  'image/jpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
} as const;

/**
 * A profile screenshot sent to the vision model (Brand Boost). 4 MiB: Vercel
 * rejects function bodies above 4.5 MB and the same multipart body also carries
 * up to 50,000 characters of PDF text.
 */
export const LINKEDIN_SCREENSHOT_RULE: FileRule = {
  extensions: {},
  mimeTypes: VISION_IMAGE_TYPES,
  maxBytes: 4 * MB,
};

/** A screenshot attached to feedback; the browser re-encodes it as JPEG before sending. */
export const FEEDBACK_SCREENSHOT_RULE: FileRule = {
  extensions: {},
  mimeTypes: VISION_IMAGE_TYPES,
  maxBytes: 5 * MB,
};

/** A profile picture: any raster image the browsers display, AVIF included. */
export const PROFILE_IMAGE_FILE_RULE: FileRule = {
  extensions: {},
  mimeTypes: { ...VISION_IMAGE_TYPES, 'image/avif': 'image/avif' },
  maxBytes: 5 * MB,
};

/** `image/png; charset=binary` → `image/png`. */
export function bareMimeType(type: string | undefined): string {
  return (type ?? '').split(';')[0].trim().toLowerCase();
}

/** Own keys only: a file named `x.constructor` must not match `Object.prototype`. */
function owns(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** The file's format under `rule`, by extension first, else MIME type; undefined when the rule has none. */
export function fileFormat<F extends string>(file: { name: string; type: string }, rule: FileRule<F>): F | undefined {
  const name = file.name.toLowerCase();
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot + 1) : '';
  const type = bareMimeType(file.type);
  if (owns(rule.extensions, extension)) return rule.extensions[extension];
  return owns(rule.mimeTypes, type) ? rule.mimeTypes[type] : undefined;
}

export type FileCheck<F extends string = string> =
  { valid: true; format: F } | { valid: false; reason: 'type' | 'size' };

/** Whether a picked file passes `rule`; the caller words the reason in the active locale. */
export function checkFile<F extends string>(
  file: { name: string; type: string; size: number },
  rule: FileRule<F>,
): FileCheck<F> {
  const format = fileFormat(file, rule);
  if (!format) return { valid: false, reason: 'type' };
  if (file.size > rule.maxBytes) return { valid: false, reason: 'size' };
  return { valid: true, format };
}

/** The `accept` attribute of a file input for `rule`: its extensions and MIME types. */
export function acceptAttribute(rule: FileRule): string {
  return [...Object.keys(rule.extensions).map((extension) => `.${extension}`), ...Object.keys(rule.mimeTypes)].join(
    ',',
  );
}

/** Largest file `rule` takes, in whole MB, for the upload hints. */
export function maxMb(rule: FileRule): number {
  return Math.floor(rule.maxBytes / MB);
}
