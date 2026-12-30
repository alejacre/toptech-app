// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildResumeDocx, buildResumeDocumentXml, resumeDocxFilename, DOCX_MEDIA_TYPE } from '@/lib/resume/docx';
import { RESUME_DOCUMENT_COPY } from '@/lib/resume/document-copy';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

const content = PDF_REQUESTS.resumeDocument.payload.result;

/**
 * The DOCX is the editable twin of the ATS PDF: same sections, same headings in
 * the document's language, real text only. A parser must find structure
 * (heading styles), a recruiter must find every contact field, and nothing the
 * user typed may break the XML.
 */
describe('buildResumeDocumentXml', () => {
  it.each(['es', 'en', 'fr', 'it'] as const)('titles every non-empty section in %s and skips empty ones', (locale) => {
    const xml = buildResumeDocumentXml(content, locale);
    const copy = RESUME_DOCUMENT_COPY[locale];
    for (const heading of [copy.summary, copy.experience, copy.education, copy.skills, copy.languages]) {
      expect(xml).toContain(`<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">${heading}</w:t>`);
    }
    expect(xml).not.toContain(copy.certifications); // fixture has none
    expect(xml).toContain(copy.present); // open-ended job
    expect(xml).toContain('Publications'); // custom section keeps its own title
  });

  it('keeps the header as plain text and escapes user content', () => {
    const xml = buildResumeDocumentXml(
      {
        ...content,
        header: { ...content.header, name: 'Ada <Lovelace> & Co' },
        skills: ['C++', 'R&D "labs"'],
      },
      'en',
    );
    expect(xml).toContain(
      '<w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">Ada &lt;Lovelace&gt; &amp; Co</w:t>',
    );
    expect(xml).toContain('ada@example.com  ·  London');
    expect(xml).toContain('C++ · R&amp;D &quot;labs&quot;');
    expect(xml).not.toMatch(/<w:tbl>|<w:drawing>|<w:txbxContent>/);
  });

  it('drops characters XML 1.0 forbids and keeps tabs, newlines and emoji', () => {
    const xml = buildResumeDocumentXml(
      {
        ...content,
        header: { ...content.header, name: 'Ada\u0000 Love\u0007lace\uFFFE\uFFFF' },
        summary: 'Line one\tand\nline two \uD83D\uDE80 broken \uD83D half \uDE80 end',
      },
      'en',
    );
    expect(xml).toContain('>Ada Lovelace</w:t>');
    expect(xml).toContain('Line one\tand\nline two \uD83D\uDE80 broken  half  end');
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u);
    // Every surrogate left is half of a pair (the rocket emoji).
    expect(xml.replace(/\uD83D\uDE80/gu, '')).not.toMatch(/[\uD800-\uDFFF]/);
  });

  it('renders bullets as their own paragraphs and dates as a range', () => {
    const xml = buildResumeDocumentXml(content, 'es');
    expect(xml).toContain('•\tWrote the first published algorithm for a machine.');
    expect(xml).toContain('1842 – Actualidad');
    expect(xml).toContain('Engineer — Babbage &amp; Co');
  });
});

describe('templates and section order', () => {
  it('orders a student CV education first, like the editor preview', () => {
    const xml = buildResumeDocumentXml(content, 'en', { careerLevel: 'student' });
    const copy = RESUME_DOCUMENT_COPY.en;
    expect(xml.indexOf(`>${copy.education}<`)).toBeLessThan(xml.indexOf(`>${copy.experience}<`));
    const classic = buildResumeDocumentXml(content, 'en');
    expect(classic.indexOf(`>${copy.experience}<`)).toBeLessThan(classic.indexOf(`>${copy.education}<`));
  });

  it('colours the modern headings and keeps the classic ones ink-only', async () => {
    const modern = await JSZip.loadAsync(await (await buildResumeDocx(content, { template: 'modern' })).arrayBuffer());
    const classic = await JSZip.loadAsync(await (await buildResumeDocx(content)).arrayBuffer());
    expect(await modern.file('word/styles.xml')!.async('string')).toContain('227577');
    expect(await classic.file('word/styles.xml')!.async('string')).not.toContain('227577');
  });
});

describe('buildResumeDocx', () => {
  it.each([
    ['es', 'es-ES'],
    ['en', 'en-GB'],
    ['fr', 'fr-FR'],
    ['it', 'it-IT'],
    [undefined, 'es-ES'],
  ] as const)('sets the proofing language for locale %s to %s', async (locale, language) => {
    const zip = await JSZip.loadAsync(await (await buildResumeDocx(content, { locale })).arrayBuffer());
    expect(await zip.file('word/styles.xml')!.async('string')).toContain(`<w:lang w:val="${language}"/>`);
  });

  it('produces a well-formed package a Word parser can open', async () => {
    const blob = await buildResumeDocx(content, { title: 'CV general', locale: 'en' });
    expect(blob.type).toBe(DOCX_MEDIA_TYPE);

    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/',
      '_rels/.rels',
      'docProps/',
      'docProps/core.xml',
      'word/',
      'word/_rels/',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ]);
    const document = await zip.file('word/document.xml')!.async('string');
    expect(document).toContain('Ada Lovelace');
    const core = await zip.file('docProps/core.xml')!.async('string');
    expect(core).toContain('<dc:title>CV general</dc:title>');
    expect(core).toContain('<dc:creator>Ada Lovelace</dc:creator>');
  });
});

describe('resumeDocxFilename', () => {
  it('keeps only ASCII letters, digits, underscores and dashes', () => {
    expect(resumeDocxFilename('cv-Álvaro Núñez / DS')).toBe('cv-Alvaro-Nunez-DS.docx');
    expect(resumeDocxFilename('***')).toBe('cv.docx');
  });
});
