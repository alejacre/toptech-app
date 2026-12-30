import { describe, expect, it, vi, type Mock } from 'vitest';
import { MAX_CV_TEXT_CHARS, MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import {
  combineCvWithMaterial,
  readMaterialFile,
  resolveExtractSource,
  type ExtractSourceDeps,
} from '@/lib/resume/cv-intake';
import type { Id } from '../../../../convex/_generated/dataModel';

const roastId = 'roast_1' as Id<'cvRoasts'>;
const image = { base64: 'c3ludGhldGlj', mediaType: 'image/jpeg' as const };
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

type MockDeps = { [K in keyof ExtractSourceDeps]: Mock<ExtractSourceDeps[K]> };

function deps(overrides: Partial<MockDeps> = {}): MockDeps {
  return {
    parseCV: vi.fn<ExtractSourceDeps['parseCV']>().mockResolvedValue(''),
    extractPageImage: vi.fn<ExtractSourceDeps['extractPageImage']>().mockResolvedValue(image),
    getScannedRoastFile: vi.fn<ExtractSourceDeps['getScannedRoastFile']>().mockResolvedValue(null),
    fetchFile: vi.fn<ExtractSourceDeps['fetchFile']>().mockResolvedValue(new Blob(['Synthetic resource marker'])),
    ...overrides,
  };
}

function upload() {
  return { kind: 'file' as const, file: new File(['CV placeholder'], 'cv-placeholder.pdf') };
}

describe('resolveExtractSource from a roast', () => {
  it('sends the roast id when the roast has its text stored', async () => {
    const d = deps();

    await expect(resolveExtractSource({ kind: 'roast', roastId }, d)).resolves.toEqual({
      ok: true,
      body: { roastId },
    });
    expect(d.getScannedRoastFile).toHaveBeenCalledWith(roastId);
    expect(d.fetchFile).not.toHaveBeenCalled();
  });

  // A scanned roast stores no text, so the server cannot read it from the roast id:
  // the browser renders the stored file again and sends its first page.
  it.each(['application/pdf', DOCX_TYPE])(
    'renders a scanned %s roast file and sends its page image',
    async (contentType) => {
      const d = deps({
        getScannedRoastFile: vi.fn().mockResolvedValue({ url: 'https://files.example.test/cv', contentType }),
      });

      await expect(resolveExtractSource({ kind: 'roast', roastId }, d)).resolves.toEqual({
        ok: true,
        body: { cvImage: image },
      });
      expect(d.fetchFile).toHaveBeenCalledWith('https://files.example.test/cv');
      const rendered = d.extractPageImage.mock.calls[0][0];
      expect(rendered).toBeInstanceOf(File);
      expect(rendered.type).toBe(contentType);
      expect(await rendered.text()).toBe('Synthetic resource marker');
    },
  );

  it('reports a scanned roast with no renderable page as too short, not as a failure', async () => {
    const d = deps({
      getScannedRoastFile: vi
        .fn()
        .mockResolvedValue({ url: 'https://files.example.test/cv', contentType: 'application/pdf' }),
      extractPageImage: vi.fn().mockResolvedValue(null),
    });

    await expect(resolveExtractSource({ kind: 'roast', roastId }, d)).resolves.toEqual({
      ok: false,
      reason: 'tooShort',
    });
  });
});

describe('resolveExtractSource from an uploaded file', () => {
  it('sends the text when it reaches the minimum length after trimming', async () => {
    const text = `  ${'x'.repeat(MIN_CV_TEXT_LENGTH)}  `;
    const d = deps({ parseCV: vi.fn().mockResolvedValue(text) });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({ ok: true, body: { cvText: text } });
    expect(d.extractPageImage).not.toHaveBeenCalled();
  });

  it('falls back to the page image when the text is short once the padding is trimmed', async () => {
    const d = deps({ parseCV: vi.fn().mockResolvedValue(`${' '.repeat(200)}${'x'.repeat(MIN_CV_TEXT_LENGTH - 1)}`) });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({ ok: true, body: { cvImage: image } });
  });

  it('uses the page image when the parser throws but the page renders', async () => {
    const d = deps({ parseCV: vi.fn().mockRejectedValue(new Error('Synthetic parse failure')) });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({ ok: true, body: { cvImage: image } });
  });

  it('refuses a CV with an unreadable page instead of sending its first page only', async () => {
    const parseError = new Error('PDF_PAGE_UNREADABLE');
    const d = deps({ parseCV: vi.fn().mockRejectedValue(parseError) });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({
      ok: false,
      reason: 'pageUnreadable',
      error: parseError,
    });
    expect(d.extractPageImage).not.toHaveBeenCalled();
  });

  it('carries the parser error when neither text nor image is available', async () => {
    const parseError = new Error('Synthetic parse failure');
    const d = deps({
      parseCV: vi.fn().mockRejectedValue(parseError),
      extractPageImage: vi.fn().mockResolvedValue(null),
    });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({
      ok: false,
      reason: 'parseFailed',
      error: parseError,
    });
  });

  // An unreadable scan is the user's file, not a bug, so it carries no error to log.
  it('reports short text with a failing image render as too short, without an error', async () => {
    const d = deps({
      parseCV: vi.fn().mockResolvedValue('CV placeholder'),
      extractPageImage: vi.fn().mockRejectedValue(new Error('Synthetic render failure')),
    });

    await expect(resolveExtractSource(upload(), d)).resolves.toEqual({ ok: false, reason: 'tooShort' });
  });

  it('sends pasted text as is when it is long enough, and refuses a short paste', async () => {
    const text = `  ${'x'.repeat(MIN_CV_TEXT_LENGTH)}  `;
    expect(await resolveExtractSource({ kind: 'text', text }, deps())).toEqual({
      ok: true,
      body: { cvText: text.trim() },
    });
    expect(await resolveExtractSource({ kind: 'text', text: 'too short' }, deps())).toEqual({
      ok: false,
      reason: 'tooShort',
    });
  });

  // /api/resume/extract refuses cvText above MAX_CV_TEXT_CHARS, so a long CV is cut, not sent whole.
  it('cuts parsed and pasted text to MAX_CV_TEXT_CHARS', async () => {
    const long = `  ${'Synthetic CV line. '.repeat(4000)}`;
    expect(long.trim().length).toBeGreaterThan(MAX_CV_TEXT_CHARS);

    const parsed = await resolveExtractSource(upload(), deps({ parseCV: vi.fn().mockResolvedValue(long) }));
    expect(parsed).toEqual({ ok: true, body: { cvText: long.slice(0, MAX_CV_TEXT_CHARS) } });

    const pasted = await resolveExtractSource({ kind: 'text', text: long }, deps());
    expect(pasted).toEqual({ ok: true, body: { cvText: long.trim().slice(0, MAX_CV_TEXT_CHARS) } });
  });
});

const file = (name: string, body: string, type = '') => new File([body], name, { type });

describe('material files', () => {
  it('reads text files directly and documents through the CV parser, named or not', async () => {
    const parse = vi.fn().mockResolvedValue('Texto del PDF');
    expect(await readMaterialFile(file('README.md', '# Proyecto\nHecho con React'), parse)).toEqual({
      title: 'README.md',
      format: 'md',
      text: '# Proyecto\nHecho con React',
    });
    expect(await readMaterialFile(file('descarga', 'x', 'application/pdf'), parse)).toEqual({
      title: 'descarga',
      format: 'pdf',
      text: 'Texto del PDF',
    });
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('refuses what "Mi material" does not take', async () => {
    const parse = vi.fn();
    await expect(readMaterialFile(file('foto.png', 'x', 'image/png'), parse)).rejects.toThrow('type');
    await expect(readMaterialFile(new File([new Uint8Array(6 * 1024 * 1024)], 'big.md'), parse)).rejects.toThrow(
      'size',
    );
    expect(parse).not.toHaveBeenCalled();
  });
});

describe('combineCvWithMaterial', () => {
  const cv = file('cv.pdf', 'x', 'application/pdf');

  it('extracts the CV and the extra documents as one text, CV first, skipping unreadable ones', async () => {
    const parse = vi.fn().mockResolvedValue('Lucía Ferrer. Marketing digital. '.repeat(4));
    const readme = file('README.md', 'Proyecto con 30 usuarios');
    const photo = file('foto.png', 'x', 'image/png');
    const { source, extras } = await combineCvWithMaterial(cv, [readme, photo], parse);

    expect(source.kind).toBe('text');
    const text = source.kind === 'text' ? source.text : '';
    expect(text.indexOf('### cv.pdf')).toBe(0);
    expect(text).toContain('### README.md\nProyecto con 30 usuarios');
    expect(text).not.toContain('foto.png');
    expect(extras).toEqual([
      { file: 'README.md', read: { title: 'README.md', format: 'md', text: 'Proyecto con 30 usuarios' } },
      { file: 'foto.png', read: null },
    ]);
  });

  it('falls back to the CV file alone when the CV cannot be read (a scan) or the text is too short', async () => {
    const extras = file('README.md', 'Proyecto con 30 usuarios. '.repeat(10));
    const scan = await combineCvWithMaterial(cv, [extras], vi.fn().mockRejectedValue(new Error('scan')));
    expect(scan.source).toEqual({ kind: 'file', file: cv });
    expect(scan.extras[0].read?.format).toBe('md');

    const short = await combineCvWithMaterial(cv, [], vi.fn().mockResolvedValue('corto'));
    expect(short.source).toEqual({ kind: 'file', file: cv });
  });
});
