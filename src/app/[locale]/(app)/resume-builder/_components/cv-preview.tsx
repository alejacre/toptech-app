'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { resumeDocumentCopy } from '@/lib/resume/document-copy';
import { resumeDocumentBlocks, type ResumeBlock } from '@/lib/resume/document-blocks';
import { resumeSectionOrder, type ResumeBodySection } from '@/lib/resume/section-order';
import type {
  ResumeCareerLevel,
  ResumeDocumentContent,
  ResumeTemplate,
} from '../../../../../../convex/lib/resumeDocumentValidators';

/** A4 at 96 dpi. */
const PAGE_W = 794;
const PAGE_H = 1123;

export type PreviewSection = 'header' | ResumeBodySection;

interface BlockProps {
  id: PreviewSection;
  title?: string;
  empty: boolean;
  hint?: string;
  modern: boolean;
  active: boolean;
  onSelect?: (section: PreviewSection) => void;
  children?: React.ReactNode;
}

function Block({ id, title, empty, hint, modern, active, onSelect, children }: BlockProps) {
  if (empty && !hint) return null;
  const body = (
    <>
      {title && (
        <h2
          className={cn(
            'mb-2 mt-3 pb-1 text-sm font-bold uppercase tracking-wider',
            modern ? 'border-b-2 border-accent/60 text-accent-link' : 'border-b border-border text-foreground',
          )}
        >
          {title}
        </h2>
      )}
      {empty ? <p className="text-sm italic text-muted-foreground">{hint}</p> : children}
    </>
  );
  const className = cn(
    '-mx-3 block w-[calc(100%+1.5rem)] rounded-md px-3 py-1 text-left transition-colors',
    active && 'bg-accent/5 ring-1 ring-accent/40',
  );
  // Clicking a part of the page opens it in the editor; the editor stays the keyboard path.
  return onSelect ? (
    <section onClick={() => onSelect(id)} className={cn(className, 'cursor-pointer hover:bg-accent/5')}>
      {body}
    </section>
  ) : (
    <section className={className}>{body}</section>
  );
}

function Bullets({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2 text-sm leading-relaxed">
          <span aria-hidden>•</span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Sections that show a placeholder line while the CV is being built. */
const HINTED: ReadonlySet<ResumeBodySection> = new Set(['summary', 'experiences', 'education', 'skills']);

function BlockBody({ block }: { block: ResumeBlock }) {
  if (block.kind === 'paragraph') return <p className="text-sm leading-relaxed">{block.text}</p>;
  if (block.kind === 'inline') return <p className="text-sm leading-relaxed">{block.items.join(' · ')}</p>;
  if (block.kind === 'bullets') return <Bullets items={block.items} />;
  return (
    <div className="space-y-3">
      {block.entries.map((entry, i) => (
        <div key={i}>
          <div className="flex items-baseline justify-between gap-4">
            <p className="text-sm font-bold">{entry.title || ' - '}</p>
            <p className="shrink-0 text-xs text-muted-foreground">{entry.dates}</p>
          </div>
          {entry.place && <p className="text-xs text-muted-foreground">{entry.place}</p>}
          <Bullets items={entry.bullets} />
        </div>
      ))}
    </div>
  );
}

interface CvPreviewProps {
  content: ResumeDocumentContent;
  /** Language of the document: headings follow it, like the exported files. */
  documentLocale: string;
  careerLevel?: ResumeCareerLevel;
  template?: ResumeTemplate;
  activeSection?: PreviewSection | null;
  onSelectSection?: (section: PreviewSection) => void;
  /** Show placeholder lines for empty sections while the CV is being built. */
  showHints?: boolean;
  className?: string;
}

/**
 * The exported CV as a page, scaled to its column: the same
 * `resumeDocumentBlocks` the ATS PDF and the DOCX render, with page breaks
 * marked, so what the person sees is what a recruiter gets.
 */
export function CvPreview({
  content,
  documentLocale,
  careerLevel,
  template = 'classic',
  activeSection,
  onSelectSection,
  showHints,
  className,
}: CvPreviewProps) {
  const t = useTranslations('tools.resumeBuilder.preview');
  const wrapRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [pages, setPages] = useState(1);
  const copy = resumeDocumentCopy(documentLocale);
  const modern = template === 'modern';

  useEffect(() => {
    const wrap = wrapRef.current;
    const page = pageRef.current;
    if (!wrap || !page) return;
    const observer = new ResizeObserver(() => {
      setScale(Math.min(1, wrap.clientWidth / PAGE_W));
      setPages(Math.max(1, Math.ceil(page.scrollHeight / PAGE_H)));
    });
    observer.observe(wrap);
    observer.observe(page);
    return () => observer.disconnect();
  }, []);

  const h = content.header;
  const { header, blocks } = resumeDocumentBlocks(content, documentLocale, careerLevel);
  const contact = header.contact;
  const blockProps = (id: PreviewSection) => ({
    id,
    modern,
    active: activeSection === id,
    onSelect: onSelectSection,
  });

  const emptyHeading: Record<ResumeBodySection, string | undefined> = {
    summary: copy.summary,
    experiences: copy.experience,
    education: copy.education,
    skills: copy.skills,
    languages: undefined,
    certifications: undefined,
    customSections: undefined,
  };
  const body = resumeSectionOrder(careerLevel).map((section) => {
    const own = blocks.filter((block) => block.section === section);
    if (own.length === 0) {
      const hint = showHints && HINTED.has(section) ? t(`hints.${section}`) : undefined;
      return <Block key={section} {...blockProps(section)} title={emptyHeading[section]} empty hint={hint} />;
    }
    return own.map((block, i) => (
      <Block key={`${section}-${i}`} {...blockProps(section)} title={block.heading} empty={false}>
        <BlockBody block={block} />
      </Block>
    ));
  });

  return (
    <div className={cn('space-y-2', className)}>
      <div ref={wrapRef} className="w-full overflow-hidden">
        <div style={{ height: (PAGE_H * pages + (pages - 1) * 12) * scale }} className="relative">
          <div
            ref={pageRef}
            role="img"
            aria-label={t('label')}
            style={{
              width: PAGE_W,
              minHeight: PAGE_H,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              visibility: scale ? 'visible' : 'hidden',
            }}
            className="absolute left-0 top-0 rounded-sm border border-border bg-white px-14 py-12 text-foreground shadow-sm"
          >
            {Array.from({ length: pages - 1 }, (_, i) => (
              <div
                key={i}
                aria-hidden
                style={{ top: PAGE_H * (i + 1) }}
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-muted-foreground/40"
              />
            ))}
            <Block {...blockProps('header')} empty={false}>
              {/* No side rule: the exported Modern PDF has none, and the preview shows the file. */}
              <div>
                <p className={cn('font-extrabold tracking-tight', modern ? 'text-4xl' : 'text-3xl')}>
                  {h.name || <span className="text-muted-foreground">{t('hints.name')}</span>}
                </p>
                {(h.headline || showHints) && (
                  <p className={cn('mt-0.5 text-base', modern ? 'text-accent-link' : 'text-muted-foreground')}>
                    {h.headline || <span className="italic">{t('hints.headline')}</span>}
                  </p>
                )}
                {contact.length > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">{contact.join('  ·  ')}</p>
                ) : (
                  showHints && <p className="mt-1 text-xs italic text-muted-foreground">{t('hints.contact')}</p>
                )}
              </div>
            </Block>
            {body}
          </div>
        </div>
      </div>
      <p className="text-center text-xs text-muted-foreground" aria-live="polite">
        {t('pages', { count: pages })}
      </p>
    </div>
  );
}
