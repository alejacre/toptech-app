import { parseSimpleMarkdown } from '@/lib/utils/simple-markdown';

export function RecruiterSection({ recruiterPerspective }: { recruiterPerspective: string }): React.ReactNode {
  return (
    <p className="whitespace-pre-wrap leading-relaxed text-foreground">{parseSimpleMarkdown(recruiterPerspective)}</p>
  );
}
