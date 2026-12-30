'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation } from 'convex/react';
import { api } from '../../../../../../../convex/_generated/api';
import type { Doc } from '../../../../../../../convex/_generated/dataModel';
import type { ResumeTemplate } from '../../../../../../../convex/lib/resumeDocumentValidators';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import { getTextAtPath } from '@/lib/resume/document-paths';
import { resumeStrength, reviewResume, type ReviewIssue } from '@/lib/resume/review';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import { resolveLocale } from '@/i18n/locales';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { useResumeEditorState } from '../../_hooks/use-resume-editor-state';
import { useResumeAssist, type AssistRequest } from '../../_hooks/use-resume-assist';
import { useResumeQuestions } from '../../_hooks/use-resume-questions';
import { MaterialPanel } from '../material/material-panel';
import { QuestionsPanel } from '../material/questions-panel';
import type { SaveState } from '../../_hooks/use-document-autosave';
import { CvPreview, type PreviewSection } from '../cv-preview';
import { ProposalPanel } from '../proposal-panel';
import { RoastImprovements, type RoastQuickWin } from '../roast-improvements';
import { DownloadDocxButton } from '../download-docx-button';
import { EditPanel, type BulletAction } from './edit-panel';
import { ReviewPanel } from './review-panel';
import { OfferPanel } from './offer-panel';
import { useFullScreenView } from '@/components/shared/floating-slots';

const TABS = ['edit', 'review', 'offer', 'material', 'preview'] as const;
type Tab = (typeof TABS)[number];
type AssistAction = BulletAction | 'summary' | 'achievements';

interface StudioProps {
  doc: Doc<'resumeDocuments'>;
  /** null = unlimited, undefined = loading, 0 = exhausted (AI buttons disabled). */
  assistsRemaining: number | null | undefined;
  roastQuickWins?: RoastQuickWin[];
  onSaveStateChange?: (state: SaveState) => void;
  onDuplicate: () => void;
  onExported: () => void;
  /** Opens on the review tab, e.g. right after an import. */
  initialTab?: Tab;
}

/**
 * The workspace for one document: edit on the left, the real page on the
 * right, and a review that always says what to fix next. Every AI action is a
 * proposal the person accepts or rejects; the review and the offer match are
 * free and run in the browser.
 */
export function Studio({
  doc,
  assistsRemaining,
  roastQuickWins,
  onSaveStateChange,
  onDuplicate,
  onExported,
  initialTab = 'edit',
}: StudioProps) {
  // The editor uses the whole phone screen: no tab bar while it is open.
  useFullScreenView();
  const t = useTranslations('tools.resumeBuilder.studio');
  const tAssist = useTranslations('tools.resumeBuilder.assist');
  const tExport = useTranslations('tools.resumeBuilder.export');
  const reportError = useErrorReporter();
  const editor = useResumeEditorState(doc);
  const assist = useResumeAssist(doc._id);
  const questions = useResumeQuestions(doc._id);
  const updateSettings = useMutation(api.resumeDocuments.updateSettings);
  const [tab, setTab] = useQueryParam('tab', TABS[0], oneOf(TABS), initialTab);
  const [active, setActive] = useState<PreviewSection | null>(null);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const template: ResumeTemplate = doc.template ?? 'classic';
  const asking = questions.phase === 'requesting' || questions.phase === 'running';
  const assistDisabled =
    assistsRemaining === 0 || assist.phase === 'requesting' || assist.phase === 'running' || asking;

  const issues = useMemo(
    () => reviewResume(editor.content, { careerLevel: doc.careerLevel, locale: doc.locale }),
    [editor.content, doc.careerLevel, doc.locale],
  );
  const score = resumeStrength(editor.content, issues);
  const scoreColors = getScoreColors(score);
  const pending = issues.filter((issue) => issue.level !== 'nice').length;

  useEffect(() => {
    onSaveStateChange?.(editor.autosave.state);
  }, [editor.autosave.state, onSaveStateChange]);

  // Focus after the edit tab has rendered the field the review pointed at.
  useEffect(() => {
    if (tab !== 'edit' || !focusPath) return;
    const frame = requestAnimationFrame(() => {
      const field = document.querySelector<HTMLElement>(`[data-path="${focusPath}"]`);
      const target = field ?? document.getElementById(`section-${focusPath.split('.')[0]}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (field ?? target?.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true });
      setFocusPath(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, focusPath]);

  const instructionFor = (action: AssistAction, currentText: string): string | undefined => {
    switch (action) {
      case 'measurable':
        return tAssist('instructions.measurable');
      case 'shorten':
        return tAssist('instructions.shorten');
      case 'achievements':
        return tAssist('instructions.achievements');
      case 'summary':
        return currentText.trim() ? undefined : tAssist('instructions.draftSummary');
      default:
        return undefined;
    }
  };

  /** The assist reads the stored document, so anything typed is saved first. */
  const startAssist = async (request: AssistRequest) => {
    if (!(await editor.autosave.flushNow())) return;
    await assist.start(request);
  };
  // A CV made for a tracked application tailors every rewrite to that job, as before.
  const tailoring = doc.jobApplicationId
    ? { kind: 'tailor' as const, jobApplicationId: doc.jobApplicationId }
    : { kind: 'improve' as const };

  /** Ask first (1 assist), then rewrite with the answers (free). */
  const askThenRewrite = async (path: string, instruction?: string) => {
    const currentText = getTextAtPath(editor.content, path);
    if (!currentText?.trim() || assistDisabled) return;
    if (!(await editor.autosave.flushNow())) return;
    await questions.start({ target: path, currentText, instruction });
  };

  const rewriteWithAnswers = (answers: Array<{ question: string; answer: string }>) => {
    const request = questions.request;
    const jobId = questions.jobId;
    questions.close();
    if (!request || !jobId) return;
    const currentText = getTextAtPath(editor.content, request.target) ?? request.currentText;
    void (async () => {
      // A failed save stops here and keeps the paid questions for this field.
      if (!(await editor.autosave.flushNow())) return;
      questions.consume();
      await assist.start({
        target: request.target,
        currentText,
        instruction: request.instruction,
        answers,
        questionsJobId: jobId,
        ...tailoring,
      });
    })();
  };

  const requestAssist = (path: string, action: AssistAction = 'improve') => {
    if (action === 'ask') return void askThenRewrite(path);
    if (action === 'achievements') return void askThenRewrite(path, tAssist('instructions.achievements'));
    const currentText = getTextAtPath(editor.content, path);
    if (currentText === null || assistDisabled) return;
    void startAssist({ target: path, currentText, instruction: instructionFor(action, currentText), ...tailoring });
  };

  const requestTailor = (path: 'summary' | 'header.headline', offerText: string, instruction?: string) => {
    const currentText = getTextAtPath(editor.content, path);
    if (currentText === null || assistDisabled) return;
    void startAssist({
      target: path,
      currentText,
      kind: 'tailor',
      offerText,
      instruction,
      jobApplicationId: doc.jobApplicationId ?? undefined,
    });
  };

  const acceptProposal = (text: string) => {
    if (assist.request && editor.applyProposal(assist.request.target, text)) assist.close();
  };

  const goTo = (issue: ReviewIssue) => {
    setTab('edit');
    setActive(issue.section);
    setFocusPath(issue.path ?? issue.section);
  };

  const fixWithAi = (issue: ReviewIssue) => {
    if (!issue.path) return;
    goTo(issue);
    if (issue.aiFix === 'summary') return requestAssist('summary', 'summary');
    requestAssist(
      issue.path,
      // A missing figure is best fixed by asking for it.
      issue.key === 'noNumber' ? 'ask' : issue.key === 'longBullet' ? 'shorten' : 'improve',
    );
  };

  const setTemplate = (next: ResumeTemplate) => {
    if (next === template) return;
    updateSettings({ id: doc._id, template: next }).catch((err) =>
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_settings' }),
    );
  };

  const exportContent = editor.content;
  const preview = (
    <CvPreview
      content={editor.content}
      documentLocale={doc.locale}
      careerLevel={doc.careerLevel}
      template={template}
      activeSection={tab === 'edit' ? active : null}
      onSelectSection={(section) => {
        setTab('edit');
        setActive(section);
        setFocusPath(section);
      }}
    />
  );

  const tabs: Array<{ id: Tab; label: string; mobileOnly?: boolean; count?: number }> = [
    { id: 'edit', label: t('tabs.edit') },
    { id: 'review', label: t('tabs.review'), count: pending },
    { id: 'offer', label: t('tabs.offer') },
    { id: 'material', label: t('tabs.material') },
    { id: 'preview', label: t('tabs.preview'), mobileOnly: true },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('review')}
            className={cn(
              'flex items-center gap-2 rounded-lg border px-3 py-1.5 text-left max-md:min-h-11',
              scoreColors.border,
              scoreColors.bgSubtle,
            )}
            aria-label={t('strengthLabel', { score })}
          >
            <span className={cn('font-display text-xl font-extrabold tabular-nums', scoreColors.text)}>{score}</span>
            <span className="text-xs leading-tight text-muted-foreground">{t('strength')}</span>
          </button>
          <div role="radiogroup" aria-label={t('template')} className="flex rounded-lg border border-border p-0.5">
            {(['classic', 'modern'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={template === option}
                onClick={() => setTemplate(option)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs transition-colors max-md:min-h-9',
                  template === option ? 'bg-accent/15 text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t(`templates.${option}`)}
              </button>
            ))}
          </div>
          {doc.targetRole && (
            <span className="truncate text-xs text-muted-foreground">{t('targetRole', { role: doc.targetRole })}</span>
          )}
        </div>

        <div role="tablist" aria-label={t('tabsLabel')} className="flex gap-1 rounded-lg border border-border p-1">
          {tabs.map(({ id, label, mobileOnly, count }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'flex flex-auto items-center justify-center gap-1 rounded-md px-1 py-2 text-xs transition-colors max-md:min-h-11 sm:text-sm',
                tab === id ? 'bg-accent/15 text-foreground' : 'text-muted-foreground hover:text-foreground',
                mobileOnly && 'lg:hidden',
              )}
            >
              {label}
              {count ? (
                <span className="rounded-full bg-warning/20 px-1.5 text-2xs tabular-nums text-foreground">{count}</span>
              ) : null}
            </button>
          ))}
        </div>

        {tab === 'edit' && (
          <EditPanel
            editor={editor}
            careerLevel={doc.careerLevel}
            activeSection={active}
            assistDisabled={assistDisabled}
            onAssist={requestAssist}
          />
        )}

        {tab === 'review' && (
          <ReviewPanel issues={issues} score={score} assistDisabled={assistDisabled} onGo={goTo} onFix={fixWithAi}>
            {roastQuickWins && roastQuickWins.length > 0 && (
              <RoastImprovements
                quickWins={roastQuickWins}
                content={editor.content}
                disabled={assistDisabled}
                onPropose={(target, currentText, instruction) =>
                  void startAssist({ target, currentText, instruction, ...tailoring })
                }
              />
            )}
          </ReviewPanel>
        )}

        {tab === 'offer' && (
          <OfferPanel
            documentId={doc._id}
            content={editor.content}
            jobApplicationId={doc.jobApplicationId}
            assistDisabled={assistDisabled}
            onAddSkill={editor.addSkill}
            onTailor={requestTailor}
            onDuplicate={onDuplicate}
          />
        )}

        {tab === 'material' && <MaterialPanel />}

        {tab === 'preview' && <div className="lg:hidden">{preview}</div>}
      </div>

      <aside aria-label={t('previewLabel')} className="space-y-3 max-lg:order-last lg:sticky lg:top-24 lg:self-start">
        <div className="hidden lg:block">
          {preview}
          <p className="mt-1 text-center text-xs text-muted-foreground">{t('clickToEdit')}</p>
        </div>
        <div className="space-y-2">
          <DownloadPdfButton
            kind="resumeDocument"
            filename={`cv-${exportContent.header.name || doc.title}`}
            payload={{
              result: exportContent,
              title: doc.title,
              locale: resolveLocale(doc.locale),
              template,
              careerLevel: doc.careerLevel,
            }}
            label={tExport('pdf')}
            onDownloaded={onExported}
          />
          <DownloadDocxButton
            content={exportContent}
            title={doc.title}
            locale={doc.locale}
            template={template}
            careerLevel={doc.careerLevel}
            onDownloaded={onExported}
          />
        </div>
      </aside>

      <QuestionsPanel
        open={questions.open}
        phase={questions.phase}
        error={questions.error}
        currentText={questions.request?.currentText ?? ''}
        questions={questions.questions}
        onRewrite={rewriteWithAnswers}
        onRetry={() => questions.request && void questions.start(questions.request)}
        onClose={questions.close}
      />
      <ProposalPanel
        request={assist.request}
        phase={assist.phase}
        error={assist.error}
        proposals={assist.proposals}
        onAccept={acceptProposal}
        onRetry={assist.retry}
        onClose={assist.close}
        assistsRemaining={assistsRemaining}
      />
    </div>
  );
}
