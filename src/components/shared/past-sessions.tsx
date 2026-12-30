'use client';

import { useTranslations, useLocale } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { toolByFeatureKey } from '@/lib/tool-catalogue';
import { formatRelativeDate } from '@/lib/utils/format-relative-date';
import { BRUTALITY_LEVELS } from '@/lib/constants/form-options';

type ToolType = 'cv' | 'salary' | 'linkedin' | 'interview' | 'coverLetter';

interface PastSessionsProps {
  toolType: ToolType;
  sessions: Array<{
    id: string;
    createdAt: number;
    [key: string]: unknown;
  }>;
}

type Translate = (key: string) => string;

const KNOWN_BRUTALITY = new Set<string>(BRUTALITY_LEVELS);

/** The roast's level in the user's language; an unknown stored value is shown as is. */
function brutalityLabel(level: unknown, tBrutality: Translate): string {
  const value = String(level);
  return KNOWN_BRUTALITY.has(value) ? tBrutality(value) : value;
}

/** History copy: cover letters are not "analyses", so they get their own title and empty state. */
export function historyCopyKey(toolType: string, key: 'title' | 'empty'): string {
  return toolType === 'coverLetter' ? `coverLetter.${key}` : key;
}

function getSubtitle(toolType: ToolType, session: Record<string, unknown>, tBrutality: Translate): string {
  switch (toolType) {
    case 'cv':
      return brutalityLabel(session.brutalityLevel, tBrutality);
    case 'salary':
      return String(session.role);
    case 'linkedin':
    case 'interview':
      return `${session.score as number}/100`;
    case 'coverLetter':
      return `${session.role}, ${session.company}`;
    default:
      return '';
  }
}

const ROW_CLASS = 'flex min-h-11 items-center gap-3 px-5 py-3';

/** The saved results of one tool, newest first, inside its history panel. */
export function PastSessions({ toolType, sessions }: PastSessionsProps) {
  const tDates = useTranslations('tools.common.dates');
  const tBrutality = useTranslations('formOptions.brutality');
  const locale = useLocale();
  // Cover letters have no page of their own per letter: their rows are not links.
  const resultHref = toolByFeatureKey(toolType).resultHref;

  return (
    <ul className="divide-y divide-border">
      {sessions.map((session) => {
        const subtitle = getSubtitle(toolType, session, tBrutality);
        const row = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">{(session.title as string) || subtitle}</span>
              {!!session.title && !!subtitle && (
                <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
              )}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {formatRelativeDate(session.createdAt, tDates, locale)}
            </span>
          </>
        );
        return (
          <li key={session.id}>
            {resultHref ? (
              <Link href={resultHref(session.id)} className={`${ROW_CLASS} transition-colors hover:bg-secondary/50`}>
                {row}
              </Link>
            ) : (
              <div className={ROW_CLASS}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
