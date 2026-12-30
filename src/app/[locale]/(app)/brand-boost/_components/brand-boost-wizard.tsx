'use client';

import { useState, useCallback } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { FileText, ImageIcon, Briefcase } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/shared/form-field';
import { FileUploadZone } from '@/components/shared/file-upload-zone';
import { ScreenshotUpload } from '@/components/feedback/screenshot-upload';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { ErrorAlert } from '@/components/shared/error-alert';
import { ToolSubmitButton, WizardPanel, WizardPill, getSubmitBlocker } from '@/components/tools/wizard-controls';
import { ToolLaunchConsent } from '@/components/tools/tool-launch-consent';
import type { CompressedImage } from '@/lib/utils/image-compression';
import { sectionAnim } from '@/lib/constants/wizard';
import { WizardProgress } from '@/components/tools/wizard-progress';
import { acceptAttribute, LINKEDIN_PDF_RULE, LINKEDIN_SCREENSHOT_RULE } from '@/lib/utils/upload-rules';
import { WizardModeSelector } from '@/components/shared/wizard-mode-selector';
import { PDFInstructionsCard } from './pdf-instructions-card';

export type UploadMode = 'pdf' | 'screenshots';

type Section = 'mode' | 'upload' | 'extras' | 'launch';

interface BrandBoostWizardProps {
  uploadMode: UploadMode | null;
  onModeChange: (mode: UploadMode) => void;
  pdfFile: File | null;
  onPDFSelect: (file: File) => void;
  onPDFClear: () => void;
  screenshotFile: File | null;
  screenshotPreview: string | null;
  onScreenshotSelect: (file: File) => void;
  onScreenshotClear: () => void;
  profileScreenshots: CompressedImage[];
  onAddProfileScreenshot: (image: CompressedImage) => void;
  onRemoveProfileScreenshot: (index: number) => void;
  targetRole: string;
  onTargetRoleChange: (value: string) => void;
  privacyConsent: boolean;
  onPrivacyConsentChange: (checked: boolean) => void;
  onSubmit: () => void;
  isFormValid: boolean;
  loading: boolean;
  error: string | null;
}

export function BrandBoostWizard({
  uploadMode,
  onModeChange,
  pdfFile,
  onPDFSelect,
  onPDFClear,
  screenshotFile,
  screenshotPreview,
  onScreenshotSelect,
  onScreenshotClear,
  profileScreenshots,
  onAddProfileScreenshot,
  onRemoveProfileScreenshot,
  targetRole,
  onTargetRoleChange,
  privacyConsent,
  onPrivacyConsentChange,
  onSubmit,
  isFormValid,
  loading,
  error,
}: BrandBoostWizardProps) {
  const tTools = useTranslations('tools.brandBoost');
  const tWizard = useTranslations('tools.brandBoost.wizard');
  const tToolsCommon = useTranslations('tools.common');

  const [editing, setEditing] = useState<Section | null>(null);

  const hasMinimumScreenshots = profileScreenshots.length >= 2;
  const hasValidTargetRole = targetRole.trim().length >= 2;

  // Section completion
  const modeDone = uploadMode !== null;
  const uploadDone = uploadMode === 'pdf' ? !!pdfFile : hasMinimumScreenshots;
  const extrasDone = hasValidTargetRole;

  function getNextSection(): Section {
    if (!modeDone) return 'mode';
    if (!uploadDone) return 'upload';
    if (!extrasDone) return 'extras';
    return 'launch';
  }

  const nextSection = getNextSection();
  const visibleSection: Section = editing ?? nextSection;

  const steps = [
    { id: 'upload', title: tWizard('steps.upload') },
    { id: 'config', title: tWizard('steps.config') },
    { id: 'analyze', title: tWizard('steps.analyze') },
  ];
  const currentStep =
    visibleSection === 'launch'
      ? 2
      : visibleSection === 'extras' || (extrasDone && visibleSection !== 'upload')
        ? 1
        : 0;

  // Handlers
  const handleModeSelect = useCallback(
    (mode: UploadMode) => {
      onModeChange(mode);
      setEditing(null);
    },
    [onModeChange],
  );

  const handleUploadComplete = useCallback(() => {
    setEditing(null);
  }, []);

  const handleExtrasContinue = useCallback(() => {
    if (!hasValidTargetRole) return;
    setEditing(null);
  }, [hasValidTargetRole]);

  // Pills
  const showModePill = modeDone && visibleSection !== 'mode';
  const showUploadPill = uploadDone && visibleSection !== 'upload';
  const showExtrasPill = extrasDone && visibleSection !== 'extras';
  const hasPills = showModePill || showUploadPill || showExtrasPill;

  const uploadPillLabel =
    uploadMode === 'pdf'
      ? (pdfFile?.name ?? tWizard('pills.pdf'))
      : tWizard('pills.screenshots', { count: profileScreenshots.length });

  const extrasPillLabel = tWizard('pills.role', { role: targetRole });
  const modeIcon = uploadMode === 'pdf' ? FileText : ImageIcon;

  return (
    <div className="space-y-4">
      <WizardProgress steps={steps} currentStep={visibleSection === 'mode' ? 0 : currentStep} />
      {/* Pills row */}
      {hasPills && (
        <div className="flex flex-wrap items-center gap-2">
          <AnimatePresence>
            {showModePill && (
              <WizardPill key="pill-mode" icon={modeIcon} onClick={() => setEditing('mode')}>
                {uploadMode === 'pdf' ? 'PDF' : tTools('modes.screenshots')}
              </WizardPill>
            )}

            {showUploadPill && (
              <WizardPill key="pill-upload" icon={modeIcon} onClick={() => setEditing('upload')}>
                {uploadPillLabel}
              </WizardPill>
            )}

            {showExtrasPill && (
              <WizardPill key="pill-extras" icon={Briefcase} onClick={() => setEditing('extras')}>
                {extrasPillLabel}
              </WizardPill>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Mode selector */}
      <AnimatePresence mode="wait">
        {visibleSection === 'mode' && (
          <m.div key="mode-grid" {...sectionAnim} className="space-y-3">
            <WizardModeSelector
              modes={[
                { key: 'pdf', label: tWizard('modes.pdf.label'), icon: FileText },
                { key: 'screenshots', label: tWizard('modes.screenshots.label'), icon: ImageIcon },
              ]}
              selected={uploadMode}
              onSelect={(key) => handleModeSelect(key as UploadMode)}
            />
          </m.div>
        )}
      </AnimatePresence>

      {/* Active section (no outer card wrapper, each section owns its own styling) */}
      <AnimatePresence mode="wait">
        {/* Upload section */}
        {visibleSection === 'upload' && (
          <m.div key="section-upload" {...sectionAnim} className="space-y-4">
            {uploadMode === 'pdf' && (
              <>
                <PDFInstructionsCard />
                <FormField label={tTools('form.pdfLabel')} required>
                  <FileUploadZone
                    onFileSelect={(file) => {
                      onPDFSelect(file);
                      handleUploadComplete();
                    }}
                    onFileClear={onPDFClear}
                    file={pdfFile}
                    accept={acceptAttribute(LINKEDIN_PDF_RULE)}
                    label={tTools('form.pdfUploadLabel')}
                    hint={tTools('form.pdfUploadHint')}
                    icon={FileText}
                    inputId="pdf-upload"
                  />
                </FormField>
              </>
            )}

            {uploadMode === 'screenshots' && (
              <>
                <FormField label={tTools('form.screenshotsLabel')} required>
                  <ScreenshotUpload
                    screenshots={profileScreenshots}
                    onAdd={onAddProfileScreenshot}
                    onRemove={onRemoveProfileScreenshot}
                    maxCount={6}
                    disabled={loading}
                  />
                  <p className="mt-2 text-xs text-muted-foreground">{tTools('form.screenshotsHint')}</p>
                </FormField>

                <div className="text-sm text-muted-foreground">
                  <p>{tTools('tips.title')}</p>
                  <ul className="list-disc pl-5">
                    <li>{tTools('tips.banner')}</li>
                    <li>{tTools('tips.headline')}</li>
                    <li>{tTools('tips.experience')}</li>
                  </ul>
                </div>

                {hasMinimumScreenshots && (
                  <Button onClick={handleUploadComplete} size="lg" className="w-full">
                    {tWizard('continue')}
                  </Button>
                )}
              </>
            )}

            {error && <ErrorAlert message={error} />}
          </m.div>
        )}

        {/* Extras section */}
        {visibleSection === 'extras' && (
          <m.div key="section-extras" {...sectionAnim} className="space-y-4">
            <WizardPanel className="space-y-4">
              <FormField label={tTools('form.targetRoleLabel')} required>
                <Input
                  id="linkedin-target-role"
                  type="text"
                  value={targetRole}
                  onChange={(e) => onTargetRoleChange(e.target.value)}
                  placeholder={tTools('form.targetRolePlaceholder')}
                />
              </FormField>

              {uploadMode === 'pdf' && (
                <FormField label={tTools('form.screenshotLabel')} hint={tWizard('extras.screenshotHint')}>
                  <FileUploadZone
                    onFileSelect={onScreenshotSelect}
                    onFileClear={onScreenshotClear}
                    file={screenshotFile}
                    accept={acceptAttribute(LINKEDIN_SCREENSHOT_RULE)}
                    label={tTools('form.screenshotUploadLabel')}
                    hint={tTools('form.screenshotUploadHint')}
                    icon={ImageIcon}
                    preview={screenshotPreview || undefined}
                    inputId="screenshot-upload"
                  />
                </FormField>
              )}
            </WizardPanel>

            <Button onClick={handleExtrasContinue} disabled={!hasValidTargetRole} size="lg" className="w-full">
              {tWizard('continue')}
            </Button>
          </m.div>
        )}

        {/* Launch section */}
        {visibleSection === 'launch' && (
          <m.div key="section-launch" {...sectionAnim} className="space-y-4">
            <ToolLaunchConsent id="brand-boost-consent" checked={privacyConsent} onChange={onPrivacyConsentChange} />

            {error && <ErrorAlert message={error} />}

            <ToolSubmitButton
              onClick={onSubmit}
              disabled={!isFormValid || !privacyConsent || loading}
              blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
              wrapperClassName="hidden sm:flex"
            >
              {tToolsCommon('buttons.analyzeProfile')}
            </ToolSubmitButton>
          </m.div>
        )}
      </AnimatePresence>

      {/* Mobile sticky CTA */}
      {modeDone && visibleSection === 'launch' && (
        <StickyBottomBar>
          <ToolSubmitButton
            onClick={onSubmit}
            disabled={!isFormValid || !privacyConsent || loading}
            blockedBy={getSubmitBlocker({ isFormValid, privacyConsent })}
          >
            {tToolsCommon('buttons.analyzeProfile')}
          </ToolSubmitButton>
        </StickyBottomBar>
      )}
    </div>
  );
}
