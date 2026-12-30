'use client';

import { useState, useCallback } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { Briefcase, ChevronDown, DollarSign } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/shared/form-field';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import {
  OptionButton,
  getSubmitBlocker,
  ToolSubmitButton,
  WizardPanel,
  WizardPill,
} from '@/components/tools/wizard-controls';
import { ToolLaunchConsent } from '@/components/tools/tool-launch-consent';
import {
  EXPERIENCE_VALUES,
  EXPERIENCE_KEY_MAP,
  LEVEL_VALUES,
  PAY_PERIODS,
  SALARY_COUNTRY_CODES,
  WORK_MODE_VALUES,
  type ExperienceValue,
  type SalaryCountryCode,
} from '@/lib/constants/form-options';
import { sectionAnim } from '@/lib/constants/wizard';
import { WizardProgress } from '@/components/tools/wizard-progress';
import type { SalaryFormData } from '@/lib/types';
import {
  getAllowedCurrencyCodes,
  getDefaultCurrencyCode,
  isSalaryCurrencyAllowed,
  type SalaryLocale,
} from '@/lib/salary/config';
import { formatSalaryAmount } from '@/lib/salary/format';

type Section = 'basics' | 'profile' | 'details' | 'launch';

interface SalaryWizardProps {
  formData: SalaryFormData;
  onFieldChange: <K extends keyof SalaryFormData>(key: K, value: SalaryFormData[K]) => void;
  privacyConsent: boolean;
  onPrivacyConsentChange: (checked: boolean) => void;
  onSubmit: () => void;
  isFormValid: boolean;
  ctaLabel: string;
  loading?: boolean;
}

export function SalaryWizard({
  formData,
  onFieldChange,
  privacyConsent,
  onPrivacyConsentChange,
  onSubmit,
  isFormValid,
  ctaLabel,
  loading = false,
}: SalaryWizardProps) {
  const tTools = useTranslations('tools.salary');
  const tWizard = useTranslations('tools.salary.wizard');
  const tExperience = useTranslations('formOptions.experience');
  const tLevel = useTranslations('formOptions.level');
  const tMarket = useTranslations('formOptions.salaryMarket');
  const tPayPeriod = useTranslations('formOptions.payPeriod');
  const tWorkMode = useTranslations('formOptions.workMode');
  const locale = useLocale() as SalaryLocale;

  const [editing, setEditing] = useState<Section | null>(null);
  const [basicsConfirmed, setBasicsConfirmed] = useState(false);
  const [profileConfirmed, setProfileConfirmed] = useState(false);
  const [detailsConfirmed, setDetailsConfirmed] = useState(false);

  // Field validity (not completion - completion requires confirm click)
  const basicsValid = !!formData.role.trim();

  // Section completion = valid + confirmed
  const basicsDone = basicsValid && basicsConfirmed;
  const profileDone = profileConfirmed;
  const detailsDone = detailsConfirmed;

  function getNextSection(): Section {
    if (!basicsDone) return 'basics';
    if (!profileDone) return 'profile';
    if (!detailsDone) return 'details';
    return 'launch';
  }

  const visibleSection: Section = editing ?? getNextSection();

  const steps = [
    { id: 'basics', title: tWizard('steps.basics') },
    { id: 'profile', title: tWizard('steps.profile') },
    { id: 'details', title: tWizard('steps.details') },
    { id: 'analyze', title: tWizard('steps.analyze') },
  ];
  const STEP_BY_SECTION: Record<Section, number> = { basics: 0, profile: 1, details: 2, launch: 3 };
  const currentStep = STEP_BY_SECTION[visibleSection];

  // Handlers (ordered by section flow: basics → profile → details)
  const handleBasicsContinue = useCallback(() => {
    if (basicsValid) {
      setBasicsConfirmed(true);
      setEditing(null);
    }
  }, [basicsValid]);

  const handleProfileContinue = useCallback(() => {
    setProfileConfirmed(true);
    setEditing(null);
  }, []);

  const handleDetailsContinue = useCallback(() => {
    setDetailsConfirmed(true);
    setEditing(null);
  }, []);

  // Pills
  const showBasicsPill = basicsDone && visibleSection !== 'basics';
  const showProfilePill = profileDone && visibleSection !== 'profile';
  const showDetailsPill = detailsDone && visibleSection !== 'details';
  const hasPills = showBasicsPill || showProfilePill || showDetailsPill;

  const basicsPillLabel = [formData.role, tMarket(formData.countryCode)].join(', ');

  const profilePillLabel = [
    tExperience(EXPERIENCE_KEY_MAP[formData.yearsExperience as ExperienceValue]),
    tLevel(formData.level),
  ].join(', ');

  const detailsPillParts: string[] = [];
  if (formData.companyOrSector) detailsPillParts.push(formData.companyOrSector);
  if (formData.currentSalary !== undefined) {
    detailsPillParts.push(
      formatSalaryAmount(formData.currentSalary, {
        countryCode: formData.countryCode,
        currencyCode: formData.currencyCode,
        payPeriod: formData.payPeriod,
        locale,
      }),
    );
  }
  detailsPillParts.push(tWorkMode(formData.workMode));
  const detailsPillLabel = detailsPillParts.join(', ');

  const handleMarketChange = (countryCode: SalaryCountryCode): void => {
    onFieldChange('countryCode', countryCode);
    if (!isSalaryCurrencyAllowed(countryCode, formData.currencyCode)) {
      onFieldChange('currencyCode', getDefaultCurrencyCode(countryCode));
    }
  };

  return (
    <div className="space-y-4">
      <WizardProgress steps={steps} currentStep={currentStep} />
      {/* Pills row */}
      {hasPills && (
        <div className="flex flex-wrap items-center gap-2">
          <AnimatePresence>
            {showBasicsPill && (
              <WizardPill
                key="pill-basics"
                icon={Briefcase}
                onClick={() => {
                  setEditing('basics');
                  setBasicsConfirmed(false);
                }}
              >
                {basicsPillLabel}
              </WizardPill>
            )}

            {showProfilePill && (
              <WizardPill
                key="pill-profile"
                onClick={() => {
                  setEditing('profile');
                  setProfileConfirmed(false);
                }}
              >
                {profilePillLabel}
              </WizardPill>
            )}

            {showDetailsPill && (
              <WizardPill
                key="pill-details"
                icon={DollarSign}
                onClick={() => {
                  setEditing('details');
                  setDetailsConfirmed(false);
                }}
              >
                {detailsPillLabel}
              </WizardPill>
            )}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence mode="wait">
        {/* Basics: Role + authoritative salary market */}
        {visibleSection === 'basics' && (
          <m.div key="section-basics" {...sectionAnim} className="space-y-4">
            <WizardPanel>
              <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
                <FormField label={tTools('form.roleLabel')} htmlFor="salary-role" required>
                  <Input
                    id="salary-role"
                    type="text"
                    value={formData.role}
                    onChange={(e) => onFieldChange('role', e.target.value)}
                    placeholder={tTools('form.rolePlaceholder')}
                  />
                </FormField>
                <FormField label={tTools('form.marketLabel')} hint={tTools('form.marketHint')} required>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        id="salary-market"
                        type="button"
                        variant="outline"
                        className="min-h-11 w-full justify-between border-border bg-background hover:bg-background"
                      >
                        {tMarket(formData.countryCode)}
                        <ChevronDown className="size-4 text-muted-foreground" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      className="max-h-72 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
                    >
                      <DropdownMenuRadioGroup
                        value={formData.countryCode}
                        onValueChange={(value) => handleMarketChange(value as SalaryCountryCode)}
                      >
                        {SALARY_COUNTRY_CODES.map((countryCode) => (
                          <DropdownMenuRadioItem key={countryCode} value={countryCode}>
                            {tMarket(countryCode)}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </FormField>
              </div>
            </WizardPanel>

            <div className="flex justify-end">
              <Button
                onClick={handleBasicsContinue}
                disabled={!basicsValid}
                size="lg"
                className="w-full sm:w-auto sm:min-w-44"
              >
                {tWizard('continue')}
              </Button>
            </div>
          </m.div>
        )}

        {/* Profile: Experience + Level */}
        {visibleSection === 'profile' && (
          <m.div key="section-profile" {...sectionAnim} className="space-y-4">
            <WizardPanel className="space-y-4">
              <fieldset>
                <legend className="mb-1.5 text-sm text-foreground">{tTools('form.experienceLabel')}</legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {EXPERIENCE_VALUES.map((value) => (
                    <OptionButton
                      key={value}
                      selected={formData.yearsExperience === value}
                      onClick={() => onFieldChange('yearsExperience', value)}
                    >
                      {tExperience(EXPERIENCE_KEY_MAP[value])}
                    </OptionButton>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-1.5 text-sm text-foreground">{tTools('form.levelLabel')}</legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {LEVEL_VALUES.map((value) => (
                    <OptionButton
                      key={value}
                      selected={formData.level === value}
                      onClick={() => onFieldChange('level', value)}
                    >
                      {tLevel(value)}
                    </OptionButton>
                  ))}
                </div>
              </fieldset>
            </WizardPanel>

            <div className="flex justify-end">
              <Button onClick={handleProfileContinue} size="lg" className="w-full sm:w-auto sm:min-w-44">
                {tWizard('continue')}
              </Button>
            </div>
          </m.div>
        )}

        {/* Details: Optional local refinement + company + salary + work mode */}
        {visibleSection === 'details' && (
          <m.div key="section-details" {...sectionAnim} className="space-y-4">
            <WizardPanel className="space-y-4">
              <FormField
                label={tTools('form.locationLabel')}
                htmlFor="salary-location"
                hint={tTools('form.locationHint')}
              >
                <Input
                  id="salary-location"
                  type="text"
                  value={formData.location}
                  onChange={(e) => onFieldChange('location', e.target.value)}
                  placeholder={tTools('form.locationPlaceholder')}
                />
              </FormField>

              <FormField label={tTools('form.companyLabel')} htmlFor="salary-company">
                <Input
                  id="salary-company"
                  type="text"
                  value={formData.companyOrSector}
                  onChange={(e) => onFieldChange('companyOrSector', e.target.value)}
                  placeholder={tTools('form.companyPlaceholder')}
                />
              </FormField>

              <FormField label={tTools('form.salaryLabel')} hint={tTools('form.salaryHint')}>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3" aria-label={tTools('form.currencyLabel')}>
                  {getAllowedCurrencyCodes(formData.countryCode).map((currencyCode) => (
                    <OptionButton
                      key={currencyCode}
                      selected={formData.currencyCode === currencyCode}
                      onClick={() => onFieldChange('currencyCode', currencyCode)}
                    >
                      {currencyCode}
                    </OptionButton>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2 mb-3" aria-label={tTools('form.payPeriodLabel')}>
                  {PAY_PERIODS.map((payPeriod) => (
                    <OptionButton
                      key={payPeriod}
                      selected={formData.payPeriod === payPeriod}
                      onClick={() => onFieldChange('payPeriod', payPeriod)}
                    >
                      {tPayPeriod(payPeriod)}
                    </OptionButton>
                  ))}
                </div>
                <Input
                  id="salary-current"
                  type="number"
                  value={formData.currentSalary ?? ''}
                  onChange={(e) => onFieldChange('currentSalary', e.target.value ? Number(e.target.value) : undefined)}
                  min="0"
                  placeholder={tTools('form.salaryPlaceholder')}
                />
              </FormField>

              <fieldset>
                <legend className="mb-1.5 text-sm text-foreground">{tTools('form.workModeLabel')}</legend>
                <div className="grid grid-cols-3 gap-2">
                  {WORK_MODE_VALUES.map((value) => (
                    <OptionButton
                      key={value}
                      selected={formData.workMode === value}
                      onClick={() => onFieldChange('workMode', value)}
                    >
                      {tWorkMode(value)}
                    </OptionButton>
                  ))}
                </div>
              </fieldset>
            </WizardPanel>

            <div className="flex justify-end">
              <Button onClick={handleDetailsContinue} size="lg" className="w-full sm:w-auto sm:min-w-44">
                {tWizard('continue')}
              </Button>
            </div>
          </m.div>
        )}

        {/* Launch */}
        {visibleSection === 'launch' && (
          <m.div key="section-launch" {...sectionAnim} className="space-y-4">
            <ToolLaunchConsent id="salary-consent" checked={privacyConsent} onChange={onPrivacyConsentChange} />

            <ToolSubmitButton
              onClick={onSubmit}
              disabled={!isFormValid || !privacyConsent || loading}
              blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
              wrapperClassName="hidden sm:flex"
            >
              {ctaLabel}
            </ToolSubmitButton>
          </m.div>
        )}
      </AnimatePresence>

      {/* Mobile sticky CTA */}
      {visibleSection === 'launch' && (
        <StickyBottomBar>
          <ToolSubmitButton
            onClick={onSubmit}
            disabled={!isFormValid || !privacyConsent || loading}
            blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
          >
            {ctaLabel}
          </ToolSubmitButton>
        </StickyBottomBar>
      )}
    </div>
  );
}
