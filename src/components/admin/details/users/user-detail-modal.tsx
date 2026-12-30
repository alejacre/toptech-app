'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Mail, MailX, Ban, X, Shield, FlaskConical, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorAlert } from '@/components/shared/error-alert';
import { useReturnFocus } from '@/hooks/use-return-focus';
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import { PlanBadge, ROLE_TONES, RoleBadge, TesterBadge } from './badges';
import { FEATURE_KEYS, type EditableFeature, type LimitValues, type UserWithCredits } from './types';
import { UserBillingSection } from './user-billing-section';

function getCreditValueColor(isUnlimited: boolean, isUnavailable: boolean, isAtLimit: boolean): string {
  if (isUnlimited) return 'text-accent-link';
  if (isUnavailable) return 'text-muted-foreground/40';
  if (isAtLimit) return 'text-destructive';
  return 'text-foreground';
}

const SECTION_TITLE_CLASSES = 'font-display text-sm font-bold text-foreground';

/** Outline toggle that takes its tone while the flag it controls is on. */
function ToggleAction({
  active,
  tone,
  icon: Icon,
  label,
  onToggle,
  disabled,
}: {
  active: boolean;
  tone: StatusColorKey;
  icon: LucideIcon;
  label: string;
  onToggle: () => void;
  disabled: boolean;
}) {
  const colors = STATUS_COLORS[tone];
  return (
    <Button
      variant="outline"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      disabled={disabled}
      className={cn('justify-start gap-2', active && [colors.border, colors.bgSubtle, colors.text])}
    >
      <Icon className="size-3.5" />
      {label}
    </Button>
  );
}

/** Full user detail modal with credits, actions, and limit editing */
export function UserDetailModal({
  user,
  onClose,
  onToggleAdmin,
  onToggleTester,
  onToggleBlock,
  onToggleNewsletter,
  onSaveLimits,
  isTogglingAdmin,
  isTogglingTester,
  isTogglingBlock,
  isTogglingNewsletter,
  isSavingLimits,
  errorMessage,
}: {
  user: UserWithCredits;
  onClose: () => void;
  onToggleAdmin: () => void;
  onToggleTester: () => void;
  onToggleBlock: () => void;
  onToggleNewsletter: () => void;
  /** Resolves true once the limits are saved. */
  onSaveLimits: (limits: LimitValues) => Promise<boolean>;
  isTogglingAdmin: boolean;
  isTogglingTester: boolean;
  isTogglingBlock: boolean;
  isTogglingNewsletter: boolean;
  isSavingLimits: boolean;
  /** Last failed action of this view, shown inside the modal so the overlay does not hide it. */
  errorMessage?: string | null;
}) {
  const t = useTranslations('admin.users');
  const locale = useLocale();
  // Opened from a table row, not a Radix Trigger: return focus to the row on close.
  const returnFocus = useReturnFocus();
  const [isEditingLimits, setIsEditingLimits] = useState(false);
  // Only the inputs this admin typed in; the others show the live override
  // (empty follows the plan), so another admin's change is never overwritten.
  const [editedValues, setEditedValues] = useState<Partial<Record<EditableFeature, string>>>({});
  // The override each edited input had when this admin first typed in it: an input only counts as
  // changed against that, so a live change by another admin to the same field is never undone.
  const [baselines, setBaselines] = useState<Partial<Record<EditableFeature, string>>>({});
  // One save at a time, whatever the parent's flag says; the inputs are locked while it runs.
  const saving = useRef(false);
  const liveValue = (key: EditableFeature) => user.limitOverrides?.[key]?.toString() ?? '';
  const valueOf = (key: EditableFeature) => editedValues[key] ?? liveValue(key);

  const isSubscribed = user.newsletterStatus === 'active';
  const createdLabel = new Intl.DateTimeFormat(getIntlLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(user.createdAt));

  // An emptied input clears the override; anything but digits (a whole number of 0 or more) blocks the save.
  const isInvalid = (key: EditableFeature) => {
    const value = editedValues[key]?.trim();
    return value !== undefined && value !== '' && !(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
  };
  // '07' and '7' are the same limit.
  const limitOf = (value: string) => (value.trim() === '' ? null : Number(value.trim()));
  const resetEdits = () => {
    setEditedValues({});
    setBaselines({});
  };
  const editedKeys = Object.keys(editedValues) as EditableFeature[];
  const changedKeys = editedKeys.filter(
    (key) => !isInvalid(key) && limitOf(editedValues[key] ?? '') !== limitOf(baselines[key] ?? ''),
  );
  const canSaveLimits = changedKeys.length > 0 && !editedKeys.some(isInvalid);
  // A saved edit is done: the editor closes, so a later save never resends it over a newer live value.
  const handleSaveLimits = async () => {
    if (saving.current || isSavingLimits || !canSaveLimits) return;
    const limits: LimitValues = {};
    for (const key of changedKeys) limits[key] = limitOf(editedValues[key] ?? '');
    saving.current = true;
    try {
      if (await onSaveLimits(limits)) {
        resetEdits();
        setIsEditingLimits(false);
      }
    } finally {
      saving.current = false;
    }
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/50 backdrop-blur-sm',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0',
          )}
        />
        {/* Radix hides the rest of the page from assistive tech; aria-modal says so explicitly. */}
        <DialogPrimitive.Content
          aria-modal="true"
          aria-describedby={undefined}
          {...returnFocus}
          className={cn(
            'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
            'w-[calc(100%-2rem)] max-w-md max-h-[90vh] overflow-y-auto',
            'bg-background border border-border rounded-lg shadow-lg',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          )}
        >
          {/* Header */}
          <div className="p-5 pb-0">
            <div className="flex items-start justify-between mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <div className="min-w-0">
                  <DialogPrimitive.Title className="text-sm font-bold text-foreground truncate">
                    {user.email}
                  </DialogPrimitive.Title>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <PlanBadge planCode={user.planCode} />
                    <span className="text-2xs text-muted-foreground">{createdLabel}</span>
                  </div>
                </div>
              </div>
              <DialogPrimitive.Close asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('detail.close')}
                  className="text-muted-foreground shrink-0"
                >
                  <X className="size-4" />
                </Button>
              </DialogPrimitive.Close>
            </div>

            {/* Badges */}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 empty:hidden">
              {user.isBlocked && <RoleBadge type="blocked" />}
              {user.isWhitelisted && <RoleBadge type="vip" />}
              {user.isAdmin && <RoleBadge type="admin" />}
              {user.isTester && <TesterBadge activatedAt={user.testerActivatedAt} />}
            </div>
            {errorMessage && <ErrorAlert message={errorMessage} className="mt-3" />}
          </div>

          {/* Credits Grid */}
          <div className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h4 className={SECTION_TITLE_CLASSES}>{t('detail.credits')}</h4>
              {!user.isWhitelisted && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={isSavingLimits}
                  onClick={() => {
                    resetEdits();
                    setIsEditingLimits(!isEditingLimits);
                  }}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {isEditingLimits ? t('detail.cancelEdit') : t('detail.edit')}
                </Button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-x-4 gap-y-3">
              {FEATURE_KEYS.map((key) => {
                const credit = user.credits[key];
                const isUnlimited = credit.limit === null;
                const isUnavailable = !isUnlimited && credit.limit === 0;
                const isAtLimit =
                  !isUnlimited && !isUnavailable && credit.limit !== null && credit.used >= credit.limit;
                const used =
                  key === 'mockInterview' && user.mockInterviewUsedIsLowerBound
                    ? t('detail.atLeast', { count: credit.used })
                    : String(credit.used);
                const valueColor = getCreditValueColor(isUnlimited, isUnavailable, isAtLimit);

                return (
                  <div key={key}>
                    <p
                      className={cn(
                        'text-2xs font-normal mb-1',
                        isUnavailable ? 'text-muted-foreground/50' : 'text-muted-foreground',
                      )}
                    >
                      {t(`features.${key}.label`)}
                    </p>
                    {isEditingLimits ? (
                      <Input
                        size="sm"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        disabled={isSavingLimits}
                        value={valueOf(key)}
                        onChange={(e) => {
                          const { value } = e.target;
                          setBaselines((b) => (key in b ? b : { ...b, [key]: liveValue(key) }));
                          setEditedValues((v) => ({ ...v, [key]: value }));
                        }}
                        placeholder={user.limitOverrides?.[key] === undefined ? (credit.limit?.toString() ?? '∞') : ''}
                        aria-label={t('detail.limitFor', { feature: t(`features.${key}.label`) })}
                        aria-invalid={isInvalid(key) || undefined}
                        className="text-center aria-invalid:border-destructive"
                      />
                    ) : (
                      <p className={cn('text-sm font-bold tabular-nums', valueColor)}>
                        {isUnlimited ? `${used}/∞` : `${used}/${credit.limit}`}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {user.mockInterviewUsedIsLowerBound && !isEditingLimits && (
              <p className="mt-3 text-2xs text-muted-foreground">{t('detail.voiceLowerBound')}</p>
            )}

            {isEditingLimits && (
              <div className="mt-3 flex items-center gap-2">
                <p className="text-2xs text-muted-foreground flex-1">{t('detail.emptyMeansPlanLimit')}</p>
                <Button size="xs" onClick={handleSaveLimits} disabled={isSavingLimits || !canSaveLimits}>
                  {isSavingLimits ? t('detail.savingLimits') : t('detail.saveLimits')}
                </Button>
              </div>
            )}
          </div>

          {/* Billing */}
          <UserBillingSection userId={user.id} />

          {/* Actions */}
          <div className="px-5 pb-5">
            <h4 className={cn(SECTION_TITLE_CLASSES, 'mb-3')}>{t('detail.actions')}</h4>
            <div className="grid grid-cols-2 gap-2">
              <ToggleAction
                active={!!user.isAdmin}
                tone={ROLE_TONES.admin}
                icon={Shield}
                label={user.isAdmin ? t('actions.removeAdmin') : t('actions.makeAdmin')}
                onToggle={onToggleAdmin}
                disabled={isTogglingAdmin}
              />
              <ToggleAction
                active={!!user.isTester}
                tone={ROLE_TONES.tester}
                icon={FlaskConical}
                label={user.isTester ? t('actions.removeTester') : t('actions.makeTester')}
                onToggle={onToggleTester}
                disabled={isTogglingTester}
              />
              <ToggleAction
                active={user.isBlocked}
                tone={ROLE_TONES.blocked}
                icon={Ban}
                label={user.isBlocked ? t('actions.unblock') : t('actions.block')}
                onToggle={onToggleBlock}
                disabled={isTogglingBlock}
              />
              <ToggleAction
                active={isSubscribed}
                tone="success"
                icon={isSubscribed ? MailX : Mail}
                label={isSubscribed ? t('actions.unsubscribe') : t('actions.subscribe')}
                onToggle={onToggleNewsletter}
                disabled={isTogglingNewsletter}
              />
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
