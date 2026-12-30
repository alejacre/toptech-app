'use client';

import { useState, useCallback } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/shared/form-field';
import { FileUploadZone } from '@/components/shared/file-upload-zone';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { ErrorAlert } from '@/components/shared/error-alert';
import {
  OptionButton,
  getSubmitBlocker,
  ToolSubmitButton,
  WizardPanel,
  WizardPill,
} from '@/components/tools/wizard-controls';
import { ToolLaunchConsent } from '@/components/tools/tool-launch-consent';
import { BRUTALITY_LEVELS, type BrutalityLevel } from '@/lib/constants/form-options';
import { WizardProgress } from '@/components/tools/wizard-progress';
import { sectionAnim } from '@/lib/constants/wizard';

type Section = 'upload' | 'launch';

interface CvRoastWizardProps {
  file: File | null;
  onFileSelect: (file: File) => void;
  onFileClear: () => void;
  /** Title of the latest saved Mi CV, offered instead of an upload. */
  savedResumeTitle?: string | null;
  usingSavedResume?: boolean;
  onUseSavedResume?: () => void;
  brutalityLevel: BrutalityLevel;
  onBrutalityChange: (level: BrutalityLevel) => void;
  targetRole: string;
  onTargetRoleChange: (value: string) => void;
  privacyConsent: boolean;
  onPrivacyConsentChange: (checked: boolean) => void;
  onSubmit: () => void;
  isFormValid: boolean;
  error: string | null;
  ctaLabel: string;
}

export function CvRoastWizard({
  file,
  onFileSelect,
  onFileClear,
  savedResumeTitle = null,
  usingSavedResume = false,
  onUseSavedResume,
  brutalityLevel,
  onBrutalityChange,
  targetRole,
  onTargetRoleChange,
  privacyConsent,
  onPrivacyConsentChange,
  onSubmit,
  isFormValid,
  error,
  ctaLabel,
}: CvRoastWizardProps) {
  const tTools = useTranslations('tools.cvRoast');
  const tWizard = useTranslations('tools.cvRoast.wizard');
  const tBrutality = useTranslations('formOptions.brutality');

  const [editing, setEditing] = useState<Section | null>(null);

  // The level and target role sit next to the submit button: the level
  // already defaults to "brutal", so a separate confirmation step only adds a click.
  const uploadDone = !!file || usingSavedResume;
  const visibleSection: Section = editing ?? (uploadDone ? 'launch' : 'upload');

  const steps = [
    { id: 'upload', title: tWizard('steps.upload') },
    { id: 'analyze', title: tWizard('steps.analyze') },
  ];
  const currentStep = visibleSection === 'launch' ? 1 : 0;

  const handleFileSelect = useCallback(
    (f: File) => {
      onFileSelect(f);
      setEditing(null);
    },
    [onFileSelect],
  );

  const showUploadPill = uploadDone && visibleSection !== 'upload';

  return (
    <div className="space-y-4">
      <WizardProgress steps={steps} currentStep={currentStep} />
      {showUploadPill && (
        <div className="flex flex-wrap items-center gap-2">
          <WizardPill icon={FileText} onClick={() => setEditing('upload')}>
            {file?.name ?? (usingSavedResume && savedResumeTitle) ?? tWizard('pills.file')}
          </WizardPill>
        </div>
      )}

      {/* Sections */}
      <AnimatePresence mode="wait">
        {/* Upload section */}
        {visibleSection === 'upload' && (
          <m.div key="section-upload" {...sectionAnim} className="space-y-4">
            <WizardPanel>
              <FormField label={tTools('form.cvLabel')} required>
                <FileUploadZone
                  onFileSelect={handleFileSelect}
                  onFileClear={onFileClear}
                  file={file}
                  accept=".pdf,.docx"
                  label={tTools('form.uploadLabel')}
                  hint={tTools('form.uploadHint')}
                  inputId="cv-upload"
                />
              </FormField>
              {savedResumeTitle && onUseSavedResume && !file && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onUseSavedResume();
                    setEditing(null);
                  }}
                  className="mt-3 h-auto min-h-11 w-full justify-start gap-2 whitespace-normal text-left"
                >
                  <FileText aria-hidden="true" />
                  <span>{tWizard('useSaved', { title: savedResumeTitle })}</span>
                </Button>
              )}
            </WizardPanel>

            {error && <ErrorAlert message={error} />}
          </m.div>
        )}

        {/* Launch section */}
        {visibleSection === 'launch' && (
          <m.div key="section-launch" {...sectionAnim} className="space-y-4">
            <WizardPanel className="space-y-4">
              <FormField label={tTools('form.brutalityLabel')} required>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {BRUTALITY_LEVELS.map((value) => (
                    <OptionButton
                      key={value}
                      selected={brutalityLevel === value}
                      onClick={() => onBrutalityChange(value)}
                    >
                      <span>{tBrutality(value)}</span>
                    </OptionButton>
                  ))}
                </div>
              </FormField>

              <FormField
                label={tTools('form.targetRoleLabel')}
                htmlFor="target-role"
                hint={tTools('form.targetRoleHint')}
              >
                <Input
                  id="target-role"
                  name="targetRole"
                  type="text"
                  value={targetRole}
                  onChange={(e) => onTargetRoleChange(e.target.value.slice(0, 200))}
                  maxLength={200}
                  placeholder={tTools('form.targetRolePlaceholder')}
                />
              </FormField>
            </WizardPanel>

            <ToolLaunchConsent
              id="cv-roast-consent"
              checked={privacyConsent}
              onChange={onPrivacyConsentChange}
              consentNamespace="tools.cvRoast"
            />

            {error && <ErrorAlert message={error} />}

            <ToolSubmitButton
              onClick={onSubmit}
              disabled={!isFormValid || !privacyConsent}
              blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
              wrapperClassName="hidden sm:flex"
            >
              {ctaLabel}
            </ToolSubmitButton>
          </m.div>
        )}
      </AnimatePresence>

      {/* Mobile sticky CTA */}
      {uploadDone && visibleSection === 'launch' && (
        <StickyBottomBar>
          <ToolSubmitButton
            onClick={onSubmit}
            disabled={!isFormValid || !privacyConsent}
            blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
          >
            {ctaLabel}
          </ToolSubmitButton>
        </StickyBottomBar>
      )}
    </div>
  );
}
