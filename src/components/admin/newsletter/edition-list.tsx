'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight, Copy, FileText, MoreHorizontal, TestTube, Trash2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { getIntlLocale } from '@/lib/utils/locale';
import type { StatusColorKey } from '@/lib/constants/design-tokens';
import { AdminListSkeleton } from '../admin-list-skeleton';
import { EmptyState } from '@/components/shared/empty-state';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { MetaLine } from '../meta-line';
import { StatusPill } from '../status-pill';
import type { Doc } from '../../../../convex/_generated/dataModel';

type Edition = Doc<'newsletterEditions'>;

interface EditionListProps {
  editions: Edition[] | undefined;
  onDelete?: (id: Edition['_id']) => void;
  onDuplicate?: (id: Edition['_id']) => void;
  onSendToAdmins?: (id: Edition['_id']) => void;
}

/** Sent is where every edition ends, so it shows its date and recipients instead of a status. */
const STATUS_TONES: Record<Exclude<Edition['status'], 'sent'>, StatusColorKey> = {
  draft: 'neutral',
  scheduled: 'accent',
  sending: 'accent',
  failed: 'danger',
};

const FILTERS = ['all', 'draft', 'scheduled', 'sent', 'failed'] as const;
type Filter = (typeof FILTERS)[number];
const isFilter = oneOf<Filter>(FILTERS);

/** A sending edition is on its way out, so it is listed with the scheduled ones. */
function filterOf(status: Edition['status']): Exclude<Filter, 'all'> {
  return status === 'sending' ? 'scheduled' : status;
}

export function EditionList({ editions, onDelete, onDuplicate, onSendToAdmins }: EditionListProps) {
  const t = useTranslations('admin.newsletter.list');
  const tStatus = useTranslations('admin.newsletter.status');
  const locale = useLocale();
  const [filter, setFilter] = useQueryParam<Filter>('status', 'all', isFilter);
  const intlLocale = getIntlLocale(locale);
  const dateTimeFormatter = new Intl.DateTimeFormat(intlLocale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateFormatter = new Intl.DateTimeFormat(intlLocale, { day: 'numeric', month: 'short', year: 'numeric' });

  if (!editions) {
    return <AdminListSkeleton rows={4} />;
  }

  if (editions.length === 0) {
    return (
      <EmptyState
        icon={FileText}
        message={t('empty')}
        action={
          <Link href="/admin/newsletter/editor" className={buttonVariants({ variant: 'outline' })}>
            {t('createFirst')}
          </Link>
        }
      />
    );
  }

  const filterIds = FILTERS.filter((id) => id !== 'failed' || editions.some((edition) => edition.status === 'failed'));
  const activeFilter = filterIds.includes(filter) ? filter : 'all';
  const visible = activeFilter === 'all' ? editions : editions.filter((e) => filterOf(e.status) === activeFilter);

  /** When it went or goes out and to how many. */
  function meta(edition: Edition): React.ReactNode[] {
    if (edition.status === 'sent') {
      return [
        edition.sentAt && dateFormatter.format(new Date(edition.sentAt)),
        t('recipients', { count: Number(edition.recipientCount) || 0 }),
      ];
    }
    return [
      <StatusPill key="status" tone={STATUS_TONES[edition.status]}>
        {tStatus(edition.status)}
      </StatusPill>,
      edition.status === 'scheduled' &&
        edition.scheduledFor &&
        dateTimeFormatter.format(new Date(edition.scheduledFor)),
    ];
  }

  return (
    <div className="space-y-3">
      <SegmentedControl<Filter>
        variant="chips"
        aria-label={t('filters.sheetTitle')}
        options={filterIds.map((id) => ({
          value: id,
          label: id === 'all' ? t('filters.all') : tStatus(id),
        }))}
        value={activeFilter}
        onChange={setFilter}
      />

      {visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('filters.empty')}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {visible.map((edition) => {
            const canOpen = edition.status !== 'sending';
            const canTest = (edition.status === 'draft' || edition.status === 'scheduled') && onSendToAdmins;
            const canDuplicate = edition.status === 'sent' && onDuplicate;

            return (
              <li
                key={edition._id}
                className="relative flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-bold text-foreground">
                    {canOpen ? (
                      // The link covers the whole row; the menu button sits above it.
                      <Link
                        href={`/admin/newsletter/editor/${edition._id}`}
                        className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      >
                        {edition.title}
                      </Link>
                    ) : (
                      edition.title
                    )}
                  </h3>
                  <MetaLine
                    className="mt-1"
                    items={[
                      // Plain campaign emails (number 0) are not Career Drop issues.
                      edition.editionNumber !== 0 && `#${edition.editionNumber ?? 1}`,
                      ...meta(edition),
                    ]}
                  />
                </div>

                {(canTest || canDuplicate || onDelete) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="relative z-10 text-muted-foreground hover:text-foreground"
                        aria-label={t('actions.more', { name: edition.title })}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {canTest && (
                        <DropdownMenuItem onSelect={() => onSendToAdmins(edition._id)} className="gap-2">
                          <TestTube className="size-4" />
                          {t('actions.sendTest')}
                        </DropdownMenuItem>
                      )}
                      {canDuplicate && (
                        <DropdownMenuItem onSelect={() => onDuplicate(edition._id)} className="gap-2">
                          <Copy className="size-4" />
                          {t('actions.duplicate')}
                        </DropdownMenuItem>
                      )}
                      {onDelete && (
                        <DropdownMenuItem onSelect={() => onDelete(edition._id)} className="gap-2 text-destructive">
                          <Trash2 className="size-4" />
                          {t('actions.delete')}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {canOpen && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
