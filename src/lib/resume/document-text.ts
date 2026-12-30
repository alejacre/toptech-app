import type { ResumeCareerLevel, ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';
import { resumeDocumentBlocks } from './document-blocks';

/**
 * A "Mi CV" document as plain text, in the same order and headings as its
 * exported files, for tools that analyse CV text. A stored document carries its
 * own `locale` and `careerLevel`.
 */
export function resumeDocumentToText(
  content: ResumeDocumentContent & { locale?: string; careerLevel?: ResumeCareerLevel },
): string {
  const { header, blocks } = resumeDocumentBlocks(content, content.locale, content.careerLevel);
  const lines = [[header.name, header.headline].filter(Boolean).join(' — '), header.contact.join(' | ')].filter(
    (line) => line,
  );
  for (const block of blocks) {
    lines.push('', block.heading);
    if (block.kind === 'paragraph') lines.push(block.text);
    else if (block.kind === 'inline') lines.push(block.items.join(', '));
    else if (block.kind === 'bullets') lines.push(...block.items);
    else {
      for (const entry of block.entries) {
        lines.push([entry.title, entry.place, entry.dates].filter(Boolean).join(' · '));
        lines.push(...entry.bullets.map((bullet) => `- ${bullet}`));
      }
    }
  }
  return lines.join('\n').trim();
}
