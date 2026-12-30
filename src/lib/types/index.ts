/**
 * Shared types for the application
 */

// AI response types
export type {
  CVRoastResponse,
  SalaryInsightsResponse,
  LinkedInReviewResponse,
  MockInterviewResponse,
  CoverLetterResponse,
  JobFitResponse,
  PercentileCategory,
  BenchmarkLevel,
  TopPerformerLevel,
} from '@/lib/ai/client';

import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SalaryLocale } from '@/lib/salary/config';

// Common form data types
export interface SalaryFormData {
  role: string;
  companyOrSector: string;
  location: string;
  yearsExperience: string;
  level: string;
  workMode: string;
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
  currentSalary?: number;
  locale: SalaryLocale;
}

import type { BillingPlanCode, ModelTier, UsageWindow } from '@/lib/constants/plans';
import type { FeatureKey } from '@/lib/constants/plan-limits';
import type { BillingStatus } from '../../../convex/lib/billingHelpers';

export type { ModelTier };

/** What `api.billing.getMyEntitlements` returns (convex/billing.ts). */
export interface UserEntitlements {
  isAuthenticated: boolean;
  planCode: BillingPlanCode;
  status: BillingStatus;
  modelTier: ModelTier;
  canUsePremium: boolean;
  featureLimit: number;
  usageWindow: UsageWindow;
  /** Uses left per feature (minutes for mockInterview); null when the plan has no cap. */
  remainingByFeature: Record<FeatureKey, number | null>;
  expiresAt?: number;
  cancelAtPeriodEnd?: boolean;
  currentPeriodEnd?: number;
  blocked?: boolean;
  blockedReason?: string;
}
