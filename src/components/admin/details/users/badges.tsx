'use client';

import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { getIntlLocale } from '@/lib/utils/locale';
import type { StatusColorKey } from '@/lib/constants/design-tokens';
import { StatusPill } from '../../status-pill';
import { planTier } from '@/lib/constants/plans';
import type { PlanTier } from './types';

/** Only a paid plan is marked; the label names it. */
const PLAN_TONES: Record<PlanTier, StatusColorKey> = {
  free: 'neutral',
  followup: 'accent',
  proMonthly: 'accent',
  pro: 'accent',
  elite: 'accent',
};

export function PlanBadge({ planCode }: { planCode?: string }) {
  const t = useTranslations('admin.users.badges');
  const tier = planTier(planCode ?? 'free') ?? 'free';
  return (
    <StatusPill tone={PLAN_TONES[tier]} size="xs">
      {t(`plan.${tier}`)}
    </StatusPill>
  );
}

type RoleType = 'blocked' | 'vip' | 'admin' | 'tester';

/**
 * Role tones, shared by the badges and the detail modal toggles. Only a block
 * is a warning sign; admin is a plain fact.
 */
export const ROLE_TONES: Record<RoleType, StatusColorKey> = {
  blocked: 'danger',
  vip: 'accent',
  admin: 'neutral',
  tester: 'accent',
};

export function RoleBadge({ type }: { type: RoleType }): ReactNode {
  const t = useTranslations('admin.users.badges');
  return (
    <StatusPill tone={ROLE_TONES[type]} size="xs">
      {t(`role.${type}`)}
    </StatusPill>
  );
}

const TESTER_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

export function TesterBadge({ activatedAt }: { activatedAt?: number }) {
  const t = useTranslations('admin.users.badges');
  const locale = useLocale();
  // Read once when the badge mounts: days left do not need to tick.
  const [now] = useState(() => Date.now());
  const expiresAt = activatedAt ? activatedAt + TESTER_DURATION_MS : 0;
  const isExpired = !activatedAt || now >= expiresAt;

  if (isExpired) {
    return (
      <StatusPill tone="neutral" size="xs">
        {t('testerExpired')}
      </StatusPill>
    );
  }

  const daysLeft = Math.ceil((expiresAt - now) / (24 * 60 * 60 * 1000));
  const expiresLabel = new Intl.DateTimeFormat(getIntlLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(expiresAt));

  return (
    <StatusPill tone={ROLE_TONES.tester} size="xs" title={t('testerExpires', { date: expiresLabel })}>
      {t('testerDaysLeft', { days: daysLeft })}
    </StatusPill>
  );
}
