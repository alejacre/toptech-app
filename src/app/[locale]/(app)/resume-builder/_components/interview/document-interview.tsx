'use client';

import { useTranslations } from 'next-intl';
import type { Doc } from '../../../../../../../convex/_generated/dataModel';
import { getTextAtPath } from '@/lib/resume/document-paths';
import { useResumeEditorState } from '../../_hooks/use-resume-editor-state';
import { useResumeAssist, type AssistRequest } from '../../_hooks/use-resume-assist';
import { ProposalPanel } from '../proposal-panel';
import { QuestionsPanel } from '../material/questions-panel';
import { useResumeQuestions } from '../../_hooks/use-resume-questions';
import { SaveStatus } from '../save-status';
import { Interview, type InterviewStep } from './interview';

interface DocumentInterviewProps {
  doc: Doc<'resumeDocuments'>;
  assistsRemaining: number | null | undefined;
  step: InterviewStep;
  onStepChange: (step: InterviewStep) => void;
  onFinish: () => void;
}

/** The guided interview on a saved document: answers autosave, AI answers arrive as proposals. */
export function DocumentInterview({ doc, assistsRemaining, step, onStepChange, onFinish }: DocumentInterviewProps) {
  const tAssist = useTranslations('tools.resumeBuilder.assist');
  const editor = useResumeEditorState(doc);
  const assist = useResumeAssist(doc._id);
  const questions = useResumeQuestions(doc._id);
  const busy =
    assist.phase === 'requesting' ||
    assist.phase === 'running' ||
    questions.phase === 'requesting' ||
    questions.phase === 'running';
  // A CV made for a tracked application tailors every rewrite to that job, as before.
  const tailoring = doc.jobApplicationId
    ? { kind: 'tailor' as const, jobApplicationId: doc.jobApplicationId }
    : { kind: 'improve' as const };

  // The assist reads the stored document, so the answers just typed are saved first.
  const startAssist = async (request: AssistRequest) => {
    if (!(await editor.autosave.flushNow())) return;
    await assist.start(request);
  };
  // Leave only once the answers are stored; a failed save stays here with its retry.
  const leave = () => {
    void editor.autosave.flushNow().then((saved) => saved && onFinish());
  };

  return (
    <>
      {editor.autosave.state === 'error' && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3">
          <SaveStatus state="error" onRetry={() => void editor.autosave.flushNow()} />
        </div>
      )}
      <Interview
        content={editor.content}
        careerLevel={doc.careerLevel}
        targetRole={doc.targetRole}
        documentLocale={doc.locale}
        template={doc.template}
        onSection={editor.edit}
        onRemove={editor.removeItem}
        ai={{ mode: 'ready', disabled: assistsRemaining === 0 || busy }}
        onConvert={(index, bulletsText) =>
          // The AI first asks what is missing (figures, scope), then rewrites with the answers.
          void (async () => {
            if (!(await editor.autosave.flushNow())) return;
            await questions.start({
              target: `experiences.${index}.bullets`,
              currentText: bulletsText,
              instruction: tAssist('instructions.achievements'),
            });
          })()
        }
        onDraftSummary={() => {
          const currentText = getTextAtPath(editor.content, 'summary') ?? '';
          void startAssist({
            target: 'summary',
            currentText,
            instruction: currentText.trim() ? undefined : tAssist('instructions.draftSummary'),
            ...tailoring,
          });
        }}
        step={step}
        onStepChange={onStepChange}
        onFinish={leave}
        onExit={leave}
      />
      <QuestionsPanel
        open={questions.open}
        phase={questions.phase}
        error={questions.error}
        currentText={questions.request?.currentText ?? ''}
        questions={questions.questions}
        onRewrite={(answers) => {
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
        }}
        onRetry={() => questions.request && void questions.start(questions.request)}
        onClose={questions.close}
      />
      <ProposalPanel
        request={assist.request}
        phase={assist.phase}
        error={assist.error}
        proposals={assist.proposals}
        onAccept={(text) => {
          if (assist.request && editor.applyProposal(assist.request.target, text)) assist.close();
        }}
        onRetry={assist.retry}
        onClose={assist.close}
        assistsRemaining={assistsRemaining}
      />
    </>
  );
}
