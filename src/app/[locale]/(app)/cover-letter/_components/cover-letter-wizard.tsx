'use client';

import { useState, useCallback } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { Briefcase, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { FormField } from '@/components/shared/form-field';
import {
  OptionButton,
  ToolSubmitButton,
  WizardPanel,
  WizardPill,
  getSubmitBlocker,
} from '@/components/tools/wizard-controls';
import { ToolLaunchConsent } from '@/components/tools/tool-launch-consent';
import { sectionAnim } from '@/lib/constants/wizard';
import { WizardProgress } from '@/components/tools/wizard-progress';

type Tone = 'professional' | 'enthusiastic' | 'concise' | 'creative';
type Section = 'source' | 'target' | 'tone' | 'context' | 'launch';

const TONE_OPTIONS: Tone[] = ['professional', 'enthusiastic', 'concise', 'creative'];

interface RecentRoast {
  id: string;
  title?: string | null;
  verdict?: string | null;
}

interface JobOption {
  _id: string;
  company: string;
  role: string;
  jobDescription?: string | null;
}

interface CoverLetterWizardProps {
  // Pickers
  recentRoasts: RecentRoast[] | undefined;
  myJobs: JobOption[] | undefined;
  selectedRoastId: string | null;
  onRoastIdChange: (id: string | null) => void;
  /** The CV text came from the saved Mi CV, so the picker names it instead of asking. */
  savedResumeInUse?: boolean;
  selectedJobId: string | null;
  onJobIdChange: (id: string | null, job?: JobOption) => void;
  hasJobApp: boolean;
  // Form fields
  company: string;
  onCompanyChange: (value: string) => void;
  role: string;
  onRoleChange: (value: string) => void;
  tone: Tone;
  onToneChange: (tone: Tone) => void;
  jobDescription: string;
  onJobDescriptionChange: (value: string) => void;
  cvContent: string;
  onCvContentChange: (value: string) => void;
  // Consent + submit
  privacyConsent: boolean;
  onPrivacyConsentChange: (checked: boolean) => void;
  onSubmit: () => void;
  isFormValid: boolean;
  loading: boolean;
  ctaLabel: string;
  loadingLabel: string;
}

export function CoverLetterWizard({
  recentRoasts,
  myJobs,
  selectedRoastId,
  onRoastIdChange,
  savedResumeInUse = false,
  selectedJobId,
  onJobIdChange,
  hasJobApp,
  company,
  onCompanyChange,
  role,
  onRoleChange,
  tone,
  onToneChange,
  jobDescription,
  onJobDescriptionChange,
  cvContent,
  onCvContentChange,
  privacyConsent,
  onPrivacyConsentChange,
  onSubmit,
  isFormValid,
  loading,
  ctaLabel,
  loadingLabel,
}: CoverLetterWizardProps) {
  const t = useTranslations('tools.coverLetter');
  const tWizard = useTranslations('tools.coverLetter.wizard');

  const [editing, setEditing] = useState<Section | null>(null);
  const [sourceConfirmed, setSourceConfirmed] = useState(false);
  const [targetConfirmed, setTargetConfirmed] = useState(false);
  const [toneConfirmed, setToneConfirmed] = useState(false);
  const [contextConfirmed, setContextConfirmed] = useState(false);

  const hasPickers = (recentRoasts && recentRoasts.length > 0) || (myJobs && myJobs.length > 0 && !hasJobApp);

  // Section completion (all require explicit confirm click)
  const sourceDone = !hasPickers || sourceConfirmed;
  const targetValid = !!(company.trim() && role.trim());
  const targetDone = targetValid && targetConfirmed;
  const toneDone = toneConfirmed;
  const contextDone = contextConfirmed;

  // Build steps dynamically (skip source if no pickers)
  const allSections: Section[] = hasPickers
    ? ['source', 'target', 'tone', 'context', 'launch']
    : ['target', 'tone', 'context', 'launch'];

  function getNextSection(): Section {
    if (!sourceDone) return 'source';
    if (!targetDone) return 'target';
    if (!toneDone) return 'tone';
    if (!contextDone) return 'context';
    return 'launch';
  }

  const visibleSection: Section = editing ?? getNextSection();

  const stepTitles: Record<Section, string> = {
    source: tWizard('steps.source'),
    target: tWizard('steps.target'),
    tone: tWizard('steps.tone'),
    context: tWizard('steps.context'),
    launch: tWizard('steps.generate'),
  };
  const steps = allSections.map((section) => ({
    id: section === 'launch' ? 'generate' : section,
    title: stepTitles[section],
  }));

  const currentStep = Math.max(0, allSections.indexOf(visibleSection));

  // Handlers (ordered by section flow)
  const handleSourceContinue = useCallback(() => {
    setSourceConfirmed(true);
    setEditing(null);
  }, []);

  const handleTargetContinue = useCallback(() => {
    if (targetValid) {
      setTargetConfirmed(true);
      setEditing(null);
    }
  }, [targetValid]);

  const handleToneContinue = useCallback(() => {
    setToneConfirmed(true);
    setEditing(null);
  }, []);

  const handleContextContinue = useCallback(() => {
    setContextConfirmed(true);
    setEditing(null);
  }, []);

  // Pills
  const showSourcePill = hasPickers && sourceDone && visibleSection !== 'source';
  const showTargetPill = targetDone && visibleSection !== 'target';
  const showTonePill = toneDone && visibleSection !== 'tone';
  const showContextPill = contextDone && visibleSection !== 'context';
  const hasPillsVisible = showSourcePill || showTargetPill || showTonePill || showContextPill;

  const sourcePillParts: string[] = [];
  if (selectedRoastId || savedResumeInUse) sourcePillParts.push('CV');
  if (selectedJobId) sourcePillParts.push(tWizard('pills.job'));
  const sourcePillLabel = sourcePillParts.length > 0 ? sourcePillParts.join(', ') : tWizard('pills.noSource');

  const contextPillLabel = jobDescription || cvContent ? tWizard('pills.extras') : tWizard('pills.noExtras');

  return (
    <div className="space-y-4">
      <WizardProgress steps={steps} currentStep={currentStep} />
      {/* Pills row */}
      {hasPillsVisible && (
        <div className="flex flex-wrap items-center gap-2">
          <AnimatePresence>
            {showSourcePill && (
              <WizardPill
                key="pill-source"
                icon={FileText}
                onClick={() => {
                  setEditing('source');
                  setSourceConfirmed(false);
                }}
              >
                {sourcePillLabel}
              </WizardPill>
            )}

            {showTargetPill && (
              <WizardPill
                key="pill-target"
                icon={Briefcase}
                onClick={() => {
                  setEditing('target');
                  setTargetConfirmed(false);
                }}
              >
                {role}, {company}
              </WizardPill>
            )}

            {showTonePill && (
              <WizardPill
                key="pill-tone"
                onClick={() => {
                  setEditing('tone');
                  setToneConfirmed(false);
                }}
              >
                {t(`form.toneOptions.${tone}`)}
              </WizardPill>
            )}

            {showContextPill && (
              <WizardPill
                key="pill-context"
                icon={FileText}
                onClick={() => {
                  setEditing('context');
                  setContextConfirmed(false);
                }}
              >
                {contextPillLabel}
              </WizardPill>
            )}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence mode="wait">
        {/* Source: Pickers (only if user has past roasts/jobs) */}
        {visibleSection === 'source' && hasPickers && (
          <m.div key="section-source" {...sectionAnim} className="space-y-4">
            <WizardPanel>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recentRoasts && recentRoasts.length > 0 && (
                  <FormField label={t('form.pickCv')} htmlFor="cl-pick-cv">
                    <NativeSelect
                      id="cl-pick-cv"
                      value={selectedRoastId ?? ''}
                      onChange={(e) => onRoastIdChange(e.target.value || null)}
                    >
                      <option value="">
                        {savedResumeInUse && !selectedRoastId
                          ? t('form.pickCvSavedResume')
                          : t('form.pickCvPlaceholder')}
                      </option>
                      {recentRoasts.map((roast) => (
                        <option key={roast.id} value={roast.id}>
                          {roast.title || roast.verdict}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                )}
                {myJobs && myJobs.length > 0 && !hasJobApp && (
                  <FormField label={t('form.pickJob')} htmlFor="cl-pick-job">
                    <NativeSelect
                      id="cl-pick-job"
                      value={selectedJobId ?? ''}
                      onChange={(e) => {
                        const id = e.target.value || null;
                        const job = id ? myJobs.find((j) => j._id === id) : undefined;
                        onJobIdChange(id, job ?? undefined);
                      }}
                    >
                      <option value="">{t('form.pickJobPlaceholder')}</option>
                      {myJobs.map((job) => (
                        <option key={job._id} value={job._id}>
                          {job.role}, {job.company}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                )}
              </div>
            </WizardPanel>

            <Button onClick={handleSourceContinue} size="lg" className="w-full">
              {tWizard('continue')}
            </Button>
          </m.div>
        )}

        {/* Target: Company + Role */}
        {visibleSection === 'target' && (
          <m.div key="section-target" {...sectionAnim} className="space-y-4">
            <WizardPanel>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label={t('form.company')} htmlFor="cover-letter-company" required>
                  <Input
                    id="cover-letter-company"
                    required
                    value={company}
                    onChange={(e) => onCompanyChange(e.target.value)}
                    placeholder={t('form.companyPlaceholder')}
                  />
                </FormField>
                <FormField label={t('form.role')} htmlFor="cover-letter-role" required>
                  <Input
                    id="cover-letter-role"
                    required
                    value={role}
                    onChange={(e) => onRoleChange(e.target.value)}
                    placeholder={t('form.rolePlaceholder')}
                  />
                </FormField>
              </div>
            </WizardPanel>

            <Button onClick={handleTargetContinue} disabled={!targetValid} size="lg" className="w-full">
              {tWizard('continue')}
            </Button>
          </m.div>
        )}

        {/* Tone selector */}
        {visibleSection === 'tone' && (
          <m.div key="section-tone" {...sectionAnim} className="space-y-4">
            <WizardPanel>
              <fieldset>
                <legend className="mb-2 text-sm text-foreground">{t('form.tone')}</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {TONE_OPTIONS.map((opt) => (
                    <OptionButton key={opt} selected={tone === opt} onClick={() => onToneChange(opt)}>
                      {t(`form.toneOptions.${opt}`)}
                    </OptionButton>
                  ))}
                </div>
              </fieldset>
            </WizardPanel>

            <Button onClick={handleToneContinue} size="lg" className="w-full">
              {tWizard('continue')}
            </Button>
          </m.div>
        )}

        {/* Context: JD + CV (optional) */}
        {visibleSection === 'context' && (
          <m.div key="section-context" {...sectionAnim} className="space-y-4">
            <WizardPanel className="space-y-3">
              <FormField label={t('form.jd')} htmlFor="cl-jd">
                <Textarea
                  id="cl-jd"
                  className="min-h-[100px] resize-none px-3 py-2 sm:text-sm"
                  value={jobDescription}
                  onChange={(e) => onJobDescriptionChange(e.target.value)}
                  placeholder={t('form.jdPlaceholder')}
                />
              </FormField>
              <FormField label={t('form.cvContent')} htmlFor="cl-cv">
                <Textarea
                  id="cl-cv"
                  className="min-h-[100px] resize-none px-3 py-2 sm:text-sm"
                  value={cvContent}
                  onChange={(e) => onCvContentChange(e.target.value)}
                  placeholder={t('form.cvContentPlaceholder')}
                />
              </FormField>
            </WizardPanel>

            <Button onClick={handleContextContinue} size="lg" className="w-full">
              {tWizard('continue')}
            </Button>
          </m.div>
        )}

        {/* Launch */}
        {visibleSection === 'launch' && (
          <m.div key="section-launch" {...sectionAnim} className="space-y-4">
            <ToolLaunchConsent id="cover-letter-consent" checked={privacyConsent} onChange={onPrivacyConsentChange} />

            <ToolSubmitButton
              onClick={onSubmit}
              disabled={!isFormValid || !privacyConsent || loading}
              blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
              wrapperClassName="hidden sm:flex"
            >
              {loading ? loadingLabel : ctaLabel}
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
            {loading ? loadingLabel : ctaLabel}
          </ToolSubmitButton>
        </StickyBottomBar>
      )}
    </div>
  );
}
