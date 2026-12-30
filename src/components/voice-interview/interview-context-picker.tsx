'use client';

import { useId } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { NativeSelect } from '@/components/ui/select';
import { resolveCv, type CvChoice, type InterviewContext } from './lib/setup-defaults';

interface ContextChoice {
  context: InterviewContext;
  applicationId: string | null;
  cv: CvChoice | null;
}

function cvValue(choice: { kind: string; id?: string }): string {
  return choice.kind === 'none' ? 'none' : `${choice.kind}:${choice.id}`;
}

function useShortDate() {
  const format = useFormatter();
  return (value: number) => format.dateTime(value, { day: 'numeric', month: 'short' });
}

/** What Marina will have read before the call: the CV and the job description of the candidatura. */
export function ContextLine({ context, applicationId, cv }: ContextChoice) {
  const t = useTranslations('tools.mockInterview.setup');
  const formatDate = useShortDate();
  const application = context.applications.find((item) => item.id === applicationId) ?? null;
  const selectedCv = resolveCv(context, applicationId, cv);
  const date = selectedCv ? formatDate(selectedCv.updatedAt) : '';
  const offerCompany = application?.hasDescription ? application.company : null;
  const uploadLink = (chunks: React.ReactNode) => (
    <Link href="/resume-builder" className="text-accent-link underline underline-offset-2">
      {chunks}
    </Link>
  );

  return (
    <p className="mt-1 text-sm text-muted-foreground">
      {selectedCv
        ? offerCompany
          ? t('contextCvAndOffer', { date, company: offerCompany })
          : t('contextCvOnly', { date })
        : offerCompany
          ? t.rich('contextOfferNoCv', { company: offerCompany, link: uploadLink })
          : t.rich('contextNoCv', { link: uploadLink })}
    </p>
  );
}

interface InterviewContextPickerProps extends ContextChoice {
  onApplicationChange: (applicationId: string | null) => void;
  onCvChange: (cv: CvChoice) => void;
}

/** The candidatura the interview is for and the CV Marina reads. */
export function InterviewContextPicker({
  context,
  applicationId,
  cv,
  onApplicationChange,
  onCvChange,
}: InterviewContextPickerProps) {
  const t = useTranslations('tools.mockInterview.setup');
  const formatDate = useShortDate();
  const applicationFieldId = useId();
  const cvFieldId = useId();
  const selectedCv = resolveCv(context, applicationId, cv);
  const { applications } = context;

  return (
    <div>
      {(applications.length > 0 || context.cvOptions.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {applications.length > 0 && (
            <div>
              <label htmlFor={applicationFieldId} className="mb-1.5 block text-sm text-foreground">
                {t('applicationLabel')}
              </label>
              <NativeSelect
                id={applicationFieldId}
                variant="ghost"
                value={applicationId ?? ''}
                onChange={(event) => onApplicationChange(event.target.value || null)}
              >
                <option value="">{t('applicationNone')}</option>
                {applications.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.role}, {item.company}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {context.cvOptions.length > 0 && (
            <div>
              <label htmlFor={cvFieldId} className="mb-1.5 block text-sm text-foreground">
                {t('cvLabel')}
              </label>
              <NativeSelect
                id={cvFieldId}
                variant="ghost"
                value={selectedCv ? cvValue(selectedCv) : 'none'}
                onChange={(event) => {
                  const [kind, id] = event.target.value.split(':');
                  onCvChange(kind === 'resume' || kind === 'roast' ? { kind, id } : { kind: 'none' });
                }}
              >
                {context.cvOptions.map((option) => (
                  <option key={cvValue(option)} value={cvValue(option)}>
                    {t('cvOption', { title: option.title, date: formatDate(option.updatedAt) })}
                  </option>
                ))}
                <option value="none">{t('cvNone')}</option>
              </NativeSelect>
            </div>
          )}
        </div>
      )}
      <ContextLine context={context} applicationId={applicationId} cv={cv} />
    </div>
  );
}
