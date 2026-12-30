'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bookmark, BookmarkCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { getScoreTone, STATUS_COLORS } from '@/lib/constants/design-tokens';
import { SELF_MAPPING_INPUT_LIMITS } from '@/lib/self-mapping/input-limits';
import { roleKey, type DiscardedRole, type SelfMapRole } from '@/lib/self-mapping/normalize';
import type { Id } from '../../../convex/_generated/dataModel';
import { RoleDetail } from './role-detail';

/** The best fits show first; the rest are one tap away. */
const ROLES_SHOWN = 8;

const REASONS = ['sector', 'pay', 'travel', 'past', 'experience'] as const;

function Fit({ fit }: { fit: number }) {
  const t = useTranslations('tools.selfMapping.role');
  return (
    <span className={cn('shrink-0 text-xs font-bold tabular-nums', STATUS_COLORS[getScoreTone(fit)].text)}>
      {t('fitShort', { fit })}
    </span>
  );
}

/** "Esto no": pick or write why, so the recompute knows what to avoid. */
function DiscardBox({ onConfirm, onCancel }: { onConfirm: (reason: string) => void; onCancel: () => void }) {
  const t = useTranslations('tools.selfMapping.discard');
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-3">
      <p className="text-sm font-bold">{t('title')}</p>
      <div className="flex flex-wrap gap-1.5">
        {REASONS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={reason === t(`reasons.${key}`)}
            onClick={() => setReason(t(`reasons.${key}`))}
            className={cn(
              'rounded-full border px-3 py-1 text-xs max-md:min-h-11',
              reason === t(`reasons.${key}`) ? 'border-accent bg-accent/10' : 'border-border bg-card',
            )}
          >
            {t(`reasons.${key}`)}
          </button>
        ))}
      </div>
      <Input
        variant="ghost"
        maxLength={SELF_MAPPING_INPUT_LIMITS.discardReason}
        value={reason}
        placeholder={t('otherPlaceholder')}
        aria-label={t('otherPlaceholder')}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={!reason.trim()} onClick={() => onConfirm(reason.trim())}>
          {t('confirm')}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}

function RoleActions({
  saved,
  canSave,
  onSave,
  onDiscard,
}: {
  saved: boolean;
  canSave: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('tools.selfMapping.role');
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={saved || !canSave} onClick={onSave}>
        {saved ? <BookmarkCheck aria-hidden /> : <Bookmark aria-hidden />}
        {saved ? t('saved') : t('save')}
      </Button>
      <Button size="sm" variant="outline" onClick={onDiscard}>
        <X aria-hidden /> {t('discard')}
      </Button>
    </div>
  );
}

/**
 * The map as a list plus the selected role: a side panel from md up, opened
 * under its role below md. Discards wait here until the user recomputes.
 */
export function RoleBrowser({
  selfMapId,
  roles,
  discarded,
  savedTitles,
  canSave,
  onSave,
  onDiscard,
}: {
  selfMapId: Id<'selfMaps'>;
  roles: SelfMapRole[];
  discarded: DiscardedRole[];
  savedTitles: string[];
  canSave: boolean;
  onSave: (title: string) => void;
  onDiscard: (discard: DiscardedRole) => void;
}) {
  const t = useTranslations('tools.selfMapping');
  // Keyed by title, not position: a discard above the open role must not open another one.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const saved = new Set(savedTitles.map(roleKey));
  const role = roles.find((r) => roleKey(r.title) === selectedKey) ?? roles[0];
  const [showAll, setShowAll] = useState(false);
  const shownRoles = showAll ? roles : roles.slice(0, ROLES_SHOWN);
  const hiddenCount = roles.length - shownRoles.length;

  const panel = (r: SelfMapRole) => (
    <>
      <RoleActions
        saved={saved.has(roleKey(r.title))}
        canSave={canSave}
        onSave={() => onSave(r.title)}
        onDiscard={() => setDiscarding(r.title)}
      />
      {discarding === r.title && (
        <DiscardBox
          onCancel={() => setDiscarding(null)}
          onConfirm={(reason) => {
            onDiscard({ title: r.title, reason });
            setDiscarding(null);
          }}
        />
      )}
      <RoleDetail role={r} selfMapId={selfMapId} />
    </>
  );

  return (
    <div className="grid items-start gap-4 md:grid-cols-[320px_1fr]">
      <div className="space-y-3">
        <ol
          className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card"
          aria-label={t('listLabel')}
        >
          {shownRoles.map((r) => {
            const isSelected = r === role;
            return (
              <li key={r.title}>
                <button
                  type="button"
                  aria-expanded={isSelected}
                  onClick={() => {
                    setSelectedKey(roleKey(r.title));
                    setDiscarding(null);
                  }}
                  className={cn(
                    'w-full p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    isSelected ? 'bg-accent/10' : 'hover:bg-muted',
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="text-sm font-bold">{r.title}</span>
                    <Fit fit={r.fit} />
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {r.companies
                      .slice(0, 3)
                      .map((c) => c.name)
                      .join(', ')}
                  </span>
                </button>
                {isSelected && <div className="space-y-4 px-3 pb-5 pt-3 md:hidden">{panel(r)}</div>}
              </li>
            );
          })}
        </ol>
        {hiddenCount > 0 && (
          <Button variant="outline" size="sm" className="w-full max-md:min-h-11" onClick={() => setShowAll(true)}>
            {t('showMore', { count: hiddenCount })}
          </Button>
        )}
        {discarded.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('discardedList', { count: discarded.length })} {discarded.map((d) => d.title).join(', ')}
          </p>
        )}
      </div>
      {role && (
        <article className="hidden space-y-4 rounded-lg border border-border bg-card p-5 md:block">
          <h2 className="text-xl font-extrabold">{role.title}</h2>
          {panel(role)}
        </article>
      )}
    </div>
  );
}
