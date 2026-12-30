import JSZip from 'jszip';
import type {
  ResumeCareerLevel,
  ResumeDocumentContent,
  ResumeTemplate,
} from '../../../convex/lib/resumeDocumentValidators';
import { resumeDocumentBlocks } from './document-blocks';
import { safeFilenameBase } from '@/lib/utils/safe-filename';
import { DOCX_MIME } from '@/lib/utils/upload-rules';

/**
 * ATS-ready DOCX of a Mi CV document, built in the browser with no document
 * library: a .docx is a zip of WordprocessingML, and this CV needs four parts.
 *
 * Renders `resumeDocumentBlocks` like the ATS PDF: one column, real text,
 * real heading styles (`Title`, `Heading1`) so a parser sees structure, bullets
 * as plain "•" paragraphs, no tables, colours, icons or text boxes. The user
 * edits the file afterwards in Word or Google Docs, which is the reason a DOCX
 * exists next to the PDF.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/**
 * Drops what XML 1.0 cannot carry: C0 controls other than tab, newline and
 * carriage return, U+FFFE/U+FFFF and unpaired surrogates. One such character
 * pasted into a CV makes Word refuse the whole file.
 */
function xmlChars(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const forbidden =
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0xfffe ||
      code === 0xffff ||
      (code >= 0xd800 && code <= 0xdfff);
    if (!forbidden) out += char;
  }
  return out;
}

function esc(text: string): string {
  return xmlChars(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface Run {
  text: string;
  bold?: boolean;
  size?: number; // half-points
  color?: string;
  /** Jump to the paragraph's right tab stop before the text. */
  tab?: boolean;
}

function run({ text, bold, size, color, tab }: Run): string {
  const props = [
    bold ? '<w:b/>' : '',
    color ? `<w:color w:val="${color}"/>` : '',
    size ? `<w:sz w:val="${size}"/>` : '',
  ]
    .filter(Boolean)
    .join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${tab ? '<w:tab/>' : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

/** A4 width minus both margins, in twentieths of a point: where right-aligned dates sit. */
const TEXT_WIDTH = 11906 - 2 * 1134;

function paragraph(
  runs: Run[],
  options: { style?: string; after?: number; indent?: number; rightTab?: boolean } = {},
): string {
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : '',
    options.rightTab ? `<w:tabs><w:tab w:val="right" w:pos="${TEXT_WIDTH}"/></w:tabs>` : '',
    options.indent ? `<w:ind w:left="${options.indent}" w:hanging="${options.indent}"/>` : '',
    options.after !== undefined ? `<w:spacing w:after="${options.after}"/>` : '',
  ]
    .filter(Boolean)
    .join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs.map(run).join('')}</w:p>`;
}

const heading = (text: string) => paragraph([{ text }], { style: 'Heading1' });
const body = (text: string) => paragraph([{ text }], { after: 80 });
const bullet = (text: string) => paragraph([{ text: `•\t${text}` }], { indent: 360, after: 40 });
const MUTED = '4A4441';
const entryTitle = (title: string, dates: string) =>
  paragraph([{ text: title, bold: true }, ...(dates ? [{ text: dates, color: MUTED, size: 19, tab: true }] : [])], {
    after: 0,
    rightTab: Boolean(dates),
  });
const entryMeta = (text: string) => paragraph([{ text, color: MUTED, size: 19 }], { after: 40 });

export interface ResumeDocxOptions {
  title?: string;
  locale?: string;
  template?: ResumeTemplate;
  careerLevel?: ResumeCareerLevel;
}

export function buildResumeDocumentXml(
  content: ResumeDocumentContent,
  locale?: string,
  options: Pick<ResumeDocxOptions, 'careerLevel'> = {},
): string {
  const { header, blocks } = resumeDocumentBlocks(content, locale, options.careerLevel);
  const parts: string[] = [];

  if (header.name) parts.push(paragraph([{ text: header.name }], { style: 'Title' }));
  if (header.headline) parts.push(paragraph([{ text: header.headline, size: 22 }], { after: 40 }));
  if (header.contact.length) {
    parts.push(paragraph([{ text: header.contact.join('  ·  '), color: MUTED, size: 19 }], { after: 160 }));
  }

  for (const block of blocks) {
    parts.push(heading(block.heading));
    if (block.kind === 'paragraph') parts.push(body(block.text));
    else if (block.kind === 'inline') parts.push(body(block.items.join(' · ')));
    else if (block.kind === 'bullets') parts.push(...block.items.map(bullet));
    else {
      for (const entry of block.entries) {
        parts.push(entryTitle(entry.title, entry.dates));
        if (entry.place) parts.push(entryMeta(entry.place));
        parts.push(...entry.bullets.map(bullet));
      }
    }
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W}"><w:body>${parts.join('')}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`
  );
}

/** Heading ink per template: the modern one takes the accent text tone (AA on white), never a fill. */
const HEADING_COLOR: Record<ResumeTemplate, { text: string; rule: string }> = {
  classic: { text: '', rule: '1C1917' },
  modern: { text: '227577', rule: '5ABBBD' },
};

/** Word proofing language per document locale; unknown locales use the Spanish default. */
const DOCX_LANGUAGE: Record<string, string> = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR', it: 'it-IT' };

function stylesXml(template: ResumeTemplate, locale: string | undefined): string {
  const language = DOCX_LANGUAGE[locale ?? 'es'] ?? DOCX_LANGUAGE.es;
  const color = HEADING_COLOR[template];
  const titleSize = template === 'modern' ? 44 : 36;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:lang w:val="${language}"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/></w:pPr><w:rPr><w:b/><w:sz w:val="${titleSize}"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:pBdr><w:bottom w:val="single" w:sz="${template === 'modern' ? 12 : 6}" w:space="1" w:color="${color.rule}"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:caps/>${color.text ? `<w:color w:val="${color.text}"/>` : ''}<w:sz w:val="20"/></w:rPr></w:style>` +
    `</w:styles>`
  );
}

const CONTENT_TYPES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
  `</Types>`;

const ROOT_RELS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
  `</Relationships>`;

const DOCUMENT_RELS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `</Relationships>`;

function coreXml(title: string, author: string | undefined): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:title>${esc(title)}</dc:title>${author ? `<dc:creator>${esc(author)}</dc:creator>` : ''}` +
    `</cp:coreProperties>`
  );
}

export const DOCX_MEDIA_TYPE = DOCX_MIME;

export async function buildResumeDocx(content: ResumeDocumentContent, options: ResumeDocxOptions = {}): Promise<Blob> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
  zip.file('_rels/.rels', ROOT_RELS_XML);
  zip.file('word/document.xml', buildResumeDocumentXml(content, options.locale, options));
  zip.file('word/styles.xml', stylesXml(options.template ?? 'classic', options.locale));
  zip.file('word/_rels/document.xml.rels', DOCUMENT_RELS_XML);
  zip.file('docProps/core.xml', coreXml(options.title ?? content.header.name ?? 'CV', content.header.name));
  return zip.generateAsync({ type: 'blob', mimeType: DOCX_MEDIA_TYPE, compression: 'DEFLATE' });
}

export function resumeDocxFilename(base: string): string {
  return `${safeFilenameBase(base, 'cv')}.docx`;
}
