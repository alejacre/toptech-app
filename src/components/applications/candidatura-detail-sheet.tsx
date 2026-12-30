'use client';

import { useEffect, useRef, useState } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { fadeInOut } from '@/lib/constants/animations';
import { useQuery, useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { Trash2, ExternalLink, X } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { focusOnMount } from '@/lib/utils/focus-on-mount';
import { PrepChecklist, type PrepStatus } from '@/components/applications/prep-checklist';
import { getCompanyLogo } from '@/components/shared/company-logo';
import { ErrorAlert } from '@/components/shared/error-alert';
import { FormField } from '@/components/shared/form-field';
import { Spinner } from '@/components/shared/spinner';

import {
  JOB_STATUSES,
  STATUS_BADGE_COLORS_WITH_BORDER,
  TERMINAL_STATUSES,
  normalizeJobStatus,
  type JobStatus,
} from '@/lib/types/job-tracker';
import { useReturnFocus } from '@/hooks/use-return-focus';
import { JobFitSection } from './job-fit-section';
import { ApplicationProgressSection } from './application-progress-section';
import { ApplicationTrackingSection } from './application-tracking-section';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { Link } from '@/i18n/navigation';
import { jobDescriptionSections } from '@/lib/job-search/extracted-job';

function JobDescriptionSection({
  description,
  fallbackLabel,
}: {
  description: string;
  fallbackLabel: string;
}): React.ReactElement {
  const sections = jobDescriptionSections(description);

  return (
    <div className="p-5 space-y-4">
      {sections ? (
        sections.map(({ label, content }) => (
          <div key={label}>
            <h3 className="mb-1.5 text-sm font-bold text-foreground">{label}</h3>
            <p className="text-sm text-foreground">{content}</p>
          </div>
        ))
      ) : (
        <>
          <h3 className="mb-2 text-sm font-bold text-foreground">{fallbackLabel}</h3>
          <p className="text-sm text-foreground whitespace-pre-wrap">{description}</p>
        </>
      )}
    </div>
  );
}

interface CandidaturaDetailSheetProps {
  jobId: Id<'jobApplications'> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CandidaturaDetailSheet({ jobId, open, onOpenChange }: CandidaturaDetailSheetProps) {
  const t = useTranslations('tools.jobTracker');
  const tDialog = useTranslations('common.dialog');
  const tAria = useTranslations('common.aria');
  // Opened from the list's state, not a Radix Trigger: return focus to the row on close.
  const returnFocus = useReturnFocus();

  const job = useQuery(api.jobApplications.getById, jobId ? { id: jobId } : 'skip');
  const prepStatus = useQuery(api.jobApplications.getPreparationStatus, jobId ? { id: jobId } : 'skip');
  const updateJob = useMutation(api.jobApplications.update);
  const updateStatus = useMutation(api.jobApplications.updateStatus);
  const removeJob = useMutation(api.jobApplications.remove);
  const track = useJobSearchEvents();
  const tWorkspace = useTranslations('jobSearch.workspace');

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingId, setDeletingId] = useState<Id<'jobApplications'> | null>(null);
  const deleting = deletingId !== null && deletingId === jobId;
  // The sheet can move on to another application while a slow delete runs.
  const openJobId = useRef(jobId);
  useEffect(() => {
    openJobId.current = jobId;
  }, [jobId]);
  // Cancelling the delete question hands focus back to the button that asked it.
  const restoreDeleteFocus = useRef(false);
  const [actionError, setActionError] = useState<'saveError' | 'statusError' | 'deleteError' | null>(null);
  const [form, setForm] = useState<{
    company: string;
    role: string;
    location: string;
    url: string;
    notes: string;
    jobDescription: string;
    salaryMin: string;
    salaryMax: string;
    referral: boolean;
  } | null>(null);

  function startEdit(): void {
    if (!job) return;
    setForm({
      company: job.company,
      role: job.role,
      location: job.location || '',
      url: job.url || '',
      notes: job.notes || '',
      jobDescription: job.jobDescription || '',
      salaryMin: job.salaryMin?.toString() || '',
      salaryMax: job.salaryMax?.toString() || '',
      referral: job.referral ?? false,
    });
    setEditing(true);
  }

  async function handleSave(): Promise<void> {
    if (!form || !jobId) return;
    setSaving(true);
    setActionError(null);
    try {
      await updateJob({
        id: jobId,
        company: form.company.trim(),
        role: form.role.trim(),
        location: form.location.trim() || undefined,
        url: form.url.trim() || undefined,
        notes: form.notes.trim() || undefined,
        jobDescription: form.jobDescription.trim() || undefined,
        salaryMin: form.salaryMin ? Number(form.salaryMin) : undefined,
        salaryMax: form.salaryMax ? Number(form.salaryMax) : undefined,
        referral: form.referral,
      });
      setEditing(false);
    } catch {
      // The form stays open with the edits so nothing typed is lost.
      setActionError('saveError');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(status: JobStatus): Promise<void> {
    if (!jobId || !job) return;
    const from = job.status;
    setActionError(null);
    try {
      await updateStatus({ id: jobId, status });
    } catch {
      setActionError('statusError');
      return;
    }
    // The mutation records the event in Convex; PostHog gets it here.
    if (from !== status) track('application_status_changed', { from, to: status }, { persist: false });
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!jobId || deleting) return;
    setActionError(null);
    setDeletingId(jobId);
    try {
      await removeJob({ id: jobId });
    } catch {
      if (openJobId.current !== jobId) return;
      restoreDeleteFocus.current = true;
      setConfirmDelete(false);
      setActionError('deleteError');
      return;
    } finally {
      setDeletingId((id) => (id === jobId ? null : id));
    }
    if (openJobId.current === jobId) handleOpenChange(false);
  }

  function handleOpenChange(nextOpen: boolean): void {
    if (!nextOpen) {
      setEditing(false);
      setForm(null);
      setConfirmDelete(false);
      setActionError(null);
    }
    onOpenChange(nextOpen);
  }

  const isTerminal = job ? TERMINAL_STATUSES.has(job.status as JobStatus) : false;
  const status = job ? normalizeJobStatus(job.status) : null;

  const prep: PrepStatus = prepStatus ?? {
    cvRoast: false,
    coverLetter: false,
    salary: false,
    mockInterview: false,
    resume: false,
    completedCount: 0,
  };

  return (
    <>
      <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay
            className={cn(
              'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm',
              'data-[state=open]:animate-in data-[state=closed]:animate-out',
              'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
              'data-[state=closed]:duration-200 data-[state=open]:duration-300',
            )}
          />
          {/* Content is only the panel, so a tap beside it lands on the overlay and closes the sheet. */}
          <DialogPrimitive.Content
            aria-describedby={undefined}
            {...returnFocus}
            className={cn(
              'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
              'w-[calc(100vw-2rem)] sm:w-[90vw] md:w-[75vw] max-w-2xl max-h-[85vh] overflow-y-auto scrollbar-hide',
              'bg-background border border-border rounded-lg shadow-lg',
              'data-[state=open]:animate-in data-[state=closed]:animate-out',
              'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
              'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
              'data-[state=closed]:duration-200 data-[state=open]:duration-300',
            )}
          >
            <DialogPrimitive.Title className="sr-only">
              {job ? `${job.company} - ${job.role}` : t('detail.dialogTitle')}
            </DialogPrimitive.Title>

            <DialogPrimitive.Close className="sticky top-2 float-right mr-2 z-10 flex size-11 items-center sm:size-9 justify-center rounded-lg opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2">
              <X className="size-4" />
              <span className="sr-only">{tAria('close')}</span>
            </DialogPrimitive.Close>

            {actionError && <ErrorAlert message={t(actionError)} className="mx-5 mt-5 mr-14" />}

            <AnimatePresence mode="wait">
              {/* Loading */}
              {job === undefined && jobId && (
                <m.div key="loading" {...fadeInOut} className="flex justify-center py-16">
                  <Spinner />
                </m.div>
              )}

              {/* Not found */}
              {job === null && (
                <m.div
                  key="not-found"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="text-center py-12 px-6"
                >
                  <p className="text-muted-foreground">{t('notFound')}</p>
                </m.div>
              )}

              {/* Content */}
              {job && jobId && (
                <m.div
                  key="content"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
                >
                  {/* Header */}
                  <div className="p-5 border-b border-border">
                    {editing && form ? (
                      <div className="space-y-2 pr-6">
                        <FormField label={t('fields.company')} htmlFor="edit-job-company" required>
                          <Input
                            id="edit-job-company"
                            value={form.company}
                            onChange={(e) => setForm((f) => f && { ...f, company: e.target.value })}
                            placeholder={t('fields.companyPlaceholder')}
                            className="text-base font-bold"
                          />
                        </FormField>
                        <FormField label={t('fields.role')} htmlFor="edit-job-role" required>
                          <Input
                            id="edit-job-role"
                            value={form.role}
                            onChange={(e) => setForm((f) => f && { ...f, role: e.target.value })}
                            placeholder={t('fields.rolePlaceholder')}
                          />
                        </FormField>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 flex-wrap pr-6">
                          {getCompanyLogo(job.company)}
                          <h2 className="font-display text-xl font-bold text-foreground">{job.company}</h2>
                          {isTerminal && (
                            <span
                              className={cn(
                                'text-2xs font-bold px-2 py-0.5 rounded-lg border',
                                STATUS_BADGE_COLORS_WITH_BORDER[job.status],
                              )}
                            >
                              {t(`status.${job.status}`)}
                            </span>
                          )}
                        </div>
                        <p className="text-muted-foreground mt-0.5">{job.role}</p>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-muted-foreground">
                          {job.referral && <span>{t('badges.referral')}</span>}
                          {job.location && <span>{job.location}</span>}
                          {job.url && (
                            <a
                              href={job.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 hover:text-accent-link"
                            >
                              <ExternalLink className="size-3" /> {t('detail.offer')}
                            </a>
                          )}
                          {(job.salaryMin || job.salaryMax) && (
                            <span>
                              {[job.salaryMin, job.salaryMax].filter((amount) => amount !== undefined).join(' – ')} €
                            </span>
                          )}
                        </div>
                      </>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {confirmDelete ? (
                        // Asked in place: the sheet is already a dialog, so no second one opens over it.
                        <div role="group" aria-labelledby="confirm-delete" className="contents">
                          <p id="confirm-delete" className="mr-2 text-sm text-foreground">
                            {t('confirmDelete')}
                          </p>
                          <Button
                            ref={focusOnMount}
                            variant="outline"
                            size="sm"
                            disabled={deleting}
                            onClick={() => {
                              setConfirmDelete(false);
                              restoreDeleteFocus.current = true;
                            }}
                          >
                            {tDialog('cancel')}
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={deleting}
                            onClick={() => void handleConfirmDelete()}
                          >
                            {t('deleteJob')}
                          </Button>
                        </div>
                      ) : editing ? (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                            {tDialog('cancel')}
                          </Button>
                          <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
                            {saving ? t('saving') : t('saveJob')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button asChild size="sm">
                            <Link href={`/applications/${jobId}`}>{tWorkspace('open')}</Link>
                          </Button>
                          <Button variant="outline" size="sm" onClick={startEdit}>
                            {t('editJob')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            ref={(button) => {
                              if (!button || !restoreDeleteFocus.current) return;
                              restoreDeleteFocus.current = false;
                              button.focus();
                            }}
                            onClick={() => setConfirmDelete(true)}
                            aria-label={t('deleteTitle')}
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </>
                      )}
                    </div>

                    {/* Extra fields when editing */}
                    {editing && form && (
                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <FormField label={t('fields.location')} htmlFor="edit-job-location">
                            <Input
                              id="edit-job-location"
                              value={form.location}
                              onChange={(e) => setForm((f) => f && { ...f, location: e.target.value })}
                              placeholder={t('fields.locationPlaceholder')}
                            />
                          </FormField>
                          <FormField label={t('fields.url')} htmlFor="edit-job-url">
                            <Input
                              id="edit-job-url"
                              value={form.url}
                              onChange={(e) => setForm((f) => f && { ...f, url: e.target.value })}
                              placeholder={t('fields.urlPlaceholder')}
                            />
                          </FormField>
                          <FormField label={t('fields.salaryMin')} htmlFor="edit-job-salaryMin">
                            <Input
                              id="edit-job-salaryMin"
                              type="number"
                              value={form.salaryMin}
                              onChange={(e) => setForm((f) => f && { ...f, salaryMin: e.target.value })}
                            />
                          </FormField>
                          <FormField label={t('fields.salaryMax')} htmlFor="edit-job-salaryMax">
                            <Input
                              id="edit-job-salaryMax"
                              type="number"
                              value={form.salaryMax}
                              onChange={(e) => setForm((f) => f && { ...f, salaryMax: e.target.value })}
                            />
                          </FormField>
                        </div>
                        <label
                          htmlFor="edit-job-referral"
                          className="flex items-center gap-2 text-sm text-foreground w-fit"
                        >
                          <Checkbox
                            id="edit-job-referral"
                            checked={form.referral}
                            onCheckedChange={(referral) => setForm((f) => f && { ...f, referral })}
                          />
                          {t('fields.referral')}
                        </label>
                        <FormField label={t('fields.notes')} htmlFor="edit-job-notes">
                          <textarea
                            id="edit-job-notes"
                            className="w-full min-h-[80px] rounded-lg border border-input bg-background px-3 py-2 text-sm resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            value={form.notes}
                            onChange={(e) => setForm((f) => f && { ...f, notes: e.target.value })}
                            placeholder={t('fields.notesPlaceholder')}
                          />
                        </FormField>
                        <FormField label={t('fields.jobDescription')} htmlFor="edit-job-jobDescription">
                          <textarea
                            id="edit-job-jobDescription"
                            className="w-full min-h-[120px] rounded-lg border border-input bg-background px-3 py-2 text-sm resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            value={form.jobDescription}
                            onChange={(e) => setForm((f) => f && { ...f, jobDescription: e.target.value })}
                            placeholder={t('fields.jobDescriptionPlaceholder')}
                          />
                        </FormField>
                      </div>
                    )}
                  </div>

                  {/* Job Fit first: the first question about a saved job is whether it fits */}
                  {!editing && <JobFitSection jobId={jobId} hasJobDescription={!!job.jobDescription} />}

                  {/* Status progression */}
                  {!isTerminal && !editing && (
                    <div className="p-5 border-b border-border">
                      <h3 className="mb-3 text-sm font-bold text-foreground">{t('fields.status')}</h3>
                      <div className="flex flex-wrap gap-2">
                        {JOB_STATUSES.map((s) => (
                          <Button
                            key={s}
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleStatusChange(s)}
                            className={cn(
                              'min-h-9 border transition-all',
                              status === s
                                ? STATUS_BADGE_COLORS_WITH_BORDER[s]
                                : TERMINAL_STATUSES.has(s)
                                  ? 'bg-background text-muted-foreground border-border hover:border-destructive/30'
                                  : 'bg-background text-muted-foreground border-border hover:border-accent/40',
                            )}
                          >
                            {t(`status.${s}`)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Channel, contact, next action and close reason (live tracker) */}
                  {!editing && <ApplicationTrackingSection job={job} />}

                  {/* Dates, interviews, outcome and history */}
                  {!editing && <ApplicationProgressSection job={job} />}

                  {/* Prep checklist */}
                  {!editing && (
                    <div className="p-5 border-b border-border">
                      <h3 className="mb-1 text-sm font-bold text-foreground">{t('detail.tools')}</h3>
                      <PrepChecklist jobId={jobId} prep={prep} />
                    </div>
                  )}

                  {/* Notes */}
                  {job.notes && !editing && (
                    <div className="p-5 border-b border-border">
                      <h3 className="mb-2 text-sm font-bold text-foreground">{t('fields.notes')}</h3>
                      <p className="text-sm text-foreground whitespace-pre-wrap">{job.notes}</p>
                    </div>
                  )}

                  {/* Job description */}
                  {job.jobDescription && !editing && (
                    <JobDescriptionSection
                      description={job.jobDescription}
                      fallbackLabel={t('fields.jobDescription')}
                    />
                  )}
                </m.div>
              )}
            </AnimatePresence>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
