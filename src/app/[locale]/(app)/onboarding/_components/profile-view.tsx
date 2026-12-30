'use client';

import { useState, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { Pencil, X, Plus, RotateCcw } from 'lucide-react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { fadeInUp } from '@/lib/constants/animations';
import type { Doc } from '../../../../../../convex/_generated/dataModel';

/**
 * Read-only profile view with inline editing for each field.
 * Shown at /onboarding when the user already has a completed profile.
 * Each field toggles between display and edit mode independently,
 * persisting changes via the `updateProfileField` Convex mutation.
 */

type Profile = Doc<'userProfiles'>;

interface ProfileViewProps {
  profile: Profile;
  onRedo: () => void;
}

const SENIORITY_OPTIONS = ['junior', 'mid', 'senior', 'staff', 'manager', 'director', 'executive'];
const TRACK_OPTIONS = ['ic', 'manager', 'mixed', 'unsure'];
const TARGET_SENIORITY_OPTIONS = ['senior', 'staff', 'manager', 'director_plus'];
const JOB_SEARCH_STATUS_OPTIONS = ['active', 'open', 'passive', 'not_looking'];
const PRIMARY_OBJECTIVE_OPTIONS = ['change_company', 'promotion', 'change_sector', 'first_job'];

function translateOptions(options: string[], t: (key: string) => string, group: string) {
  return Object.fromEntries(options.map((opt) => [opt, t(`fields.${group}.${opt}`)]));
}

export function ProfileView({ profile, onRedo }: ProfileViewProps) {
  const t = useTranslations('onboarding.profile');
  const updateField = useMutation(api.onboarding.updateProfileField);

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
      <m.div {...fadeInUp} className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-extrabold text-foreground mb-1">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5">
              <RotateCcw className="size-3.5" />
              {t('redo')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('redo')}</AlertDialogTitle>
              <AlertDialogDescription>{t('redoConfirm')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('redoCancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={onRedo}>{t('redoAccept')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </m.div>

      <m.div {...fadeInUp}>
        <EditableTextarea
          label={t('fields.summary')}
          value={profile.summary}
          onSave={(val) => updateField({ field: 'summary', value: val })}
          saveLabel={t('save')}
          cancelLabel={t('cancel')}
        />
      </m.div>

      <m.div {...fadeInUp}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <EditableText
            label={t('fields.sector')}
            value={profile.structuredProfile?.sector ?? ''}
            onSave={(val) => updateField({ field: 'structuredProfile.sector', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
          <EditableText
            label={t('fields.targetRole')}
            value={profile.structuredProfile?.targetRole ?? ''}
            onSave={(val) => updateField({ field: 'structuredProfile.targetRole', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
          <EditableSelect
            label={t('fields.seniorityLevel')}
            value={profile.structuredProfile?.seniorityLevel ?? ''}
            options={SENIORITY_OPTIONS}
            optionLabels={translateOptions(SENIORITY_OPTIONS, t, 'seniorityLevelOptions')}
            onSave={(val) => updateField({ field: 'structuredProfile.seniorityLevel', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
          <EditableNumber
            label={t('fields.yearsOfExperience')}
            value={profile.structuredProfile?.yearsOfExperience ?? 0}
            onSave={(val) => updateField({ field: 'structuredProfile.yearsOfExperience', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
          <EditableSelect
            label={t('fields.primaryObjective')}
            value={profile.structuredProfile?.primaryObjective ?? ''}
            options={PRIMARY_OBJECTIVE_OPTIONS}
            optionLabels={translateOptions(PRIMARY_OBJECTIVE_OPTIONS, t, 'primaryObjectiveOptions')}
            onSave={(val) => updateField({ field: 'structuredProfile.primaryObjective', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
          <EditableSelect
            label={t('fields.jobSearchStatus')}
            value={profile.structuredProfile?.jobSearchStatus ?? ''}
            options={JOB_SEARCH_STATUS_OPTIONS}
            optionLabels={translateOptions(JOB_SEARCH_STATUS_OPTIONS, t, 'jobSearchStatusOptions')}
            onSave={(val) => updateField({ field: 'structuredProfile.jobSearchStatus', value: val })}
            saveLabel={t('save')}
            cancelLabel={t('cancel')}
          />
        </div>
      </m.div>

      {profile.structuredProfile?.aspirations && (
        <m.div {...fadeInUp}>
          <h2 className="font-display text-lg font-bold text-foreground mb-3">{t('fields.aspirations')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <EditableSelect
              label={t('fields.trackPreference')}
              value={profile.structuredProfile.aspirations.trackPreference ?? ''}
              options={TRACK_OPTIONS}
              optionLabels={translateOptions(TRACK_OPTIONS, t, 'trackPreferenceOptions')}
              onSave={(val) => updateField({ field: 'structuredProfile.aspirations.trackPreference', value: val })}
              saveLabel={t('save')}
              cancelLabel={t('cancel')}
            />
            <EditableText
              label={t('fields.aspirationTargetRole')}
              value={profile.structuredProfile.aspirations.targetRole ?? ''}
              displayValue={
                profile.structuredProfile.aspirations.targetRole === 'same'
                  ? t('fields.aspirationTargetRoleSame')
                  : undefined
              }
              onSave={(val) => updateField({ field: 'structuredProfile.aspirations.targetRole', value: val })}
              saveLabel={t('save')}
              cancelLabel={t('cancel')}
            />
            <EditableSelect
              label={t('fields.targetSeniority')}
              value={profile.structuredProfile.aspirations.targetSeniority ?? ''}
              options={TARGET_SENIORITY_OPTIONS}
              optionLabels={translateOptions(TARGET_SENIORITY_OPTIONS, t, 'targetSeniorityOptions')}
              onSave={(val) => updateField({ field: 'structuredProfile.aspirations.targetSeniority', value: val })}
              saveLabel={t('save')}
              cancelLabel={t('cancel')}
            />
          </div>
        </m.div>
      )}

      <m.div {...fadeInUp}>
        <EditableTags
          label={t('fields.keySkills')}
          values={profile.structuredProfile?.keySkills ?? []}
          onSave={(val) => updateField({ field: 'structuredProfile.keySkills', value: val })}
          saveLabel={t('save')}
          cancelLabel={t('cancel')}
          addTagLabel={t('addTag')}
        />
      </m.div>

      <m.div {...fadeInUp}>
        <EditableTags
          label={t('fields.painPoints')}
          values={profile.structuredProfile?.painPoints ?? []}
          onSave={(val) => updateField({ field: 'structuredProfile.painPoints', value: val })}
          saveLabel={t('save')}
          cancelLabel={t('cancel')}
          addTagLabel={t('addTag')}
        />
      </m.div>
    </div>
  );
}

// Shared field components

/** Icon-only: named after the field it edits. */
function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  const t = useTranslations('onboarding.profile');
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={t('editField', { field: label })}
      className="h-auto p-1 max-md:-my-2 max-md:min-h-11 max-md:min-w-11"
    >
      <Pencil className="size-3.5 text-muted-foreground hover:text-foreground" aria-hidden="true" />
    </Button>
  );
}

/** Shown instead of a bare "-": says the field is empty and opens its editor. */
function AddValueButton({ label, onClick }: { label: string; onClick: () => void }) {
  const t = useTranslations('onboarding.profile');
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      onClick={onClick}
      aria-label={t('addField', { field: label })}
      className="h-auto gap-1 p-0 text-accent-link"
    >
      <Plus className="size-3.5" aria-hidden="true" />
      {t('addValue')}
    </Button>
  );
}

function SaveCancelButtons({
  onSave,
  onCancel,
  saveLabel,
  cancelLabel,
}: {
  onSave: () => void;
  onCancel: () => void;
  saveLabel: string;
  cancelLabel: string;
}) {
  return (
    <div className="flex gap-2">
      <Button size="sm" onClick={onSave}>
        {saveLabel}
      </Button>
      <Button size="sm" variant="outline" onClick={onCancel}>
        {cancelLabel}
      </Button>
    </div>
  );
}

function FieldCard({ label, editing, children }: { label: string; editing: boolean; children: ReactNode }) {
  return (
    <div className={cn('border-b border-border pb-3', editing && 'space-y-2')}>
      {editing && <label className="text-xs font-normal text-muted-foreground">{label}</label>}
      {children}
    </div>
  );
}

interface EditableFieldProps {
  label: string;
  saveLabel: string;
  cancelLabel: string;
}

function EditableText({
  label,
  value,
  displayValue,
  onSave,
  saveLabel,
  cancelLabel,
}: EditableFieldProps & {
  value: string;
  displayValue?: string;
  onSave: (val: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  function handleCancel() {
    setDraft(value);
    setEditing(false);
  }

  async function handleSave() {
    await onSave(draft);
    setEditing(false);
  }

  if (editing) {
    return (
      <FieldCard label={label} editing>
        <Input aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
        <SaveCancelButtons
          onSave={handleSave}
          onCancel={handleCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </FieldCard>
    );
  }

  return (
    <FieldCard label={label} editing={false}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-normal text-muted-foreground">{label}</span>
        <EditButton label={label} onClick={() => setEditing(true)} />
      </div>
      {value ? (
        <p className="text-sm text-foreground">{displayValue ?? value}</p>
      ) : (
        <AddValueButton label={label} onClick={() => setEditing(true)} />
      )}
    </FieldCard>
  );
}

function EditableNumber({
  label,
  value,
  onSave,
  saveLabel,
  cancelLabel,
}: EditableFieldProps & {
  value: number;
  onSave: (val: number) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  function handleCancel() {
    setDraft(String(value));
    setEditing(false);
  }

  async function handleSave() {
    await onSave(Number(draft) || 0);
    setEditing(false);
  }

  if (editing) {
    return (
      <FieldCard label={label} editing>
        <Input aria-label={label} type="number" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
        <SaveCancelButtons
          onSave={handleSave}
          onCancel={handleCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </FieldCard>
    );
  }

  return (
    <FieldCard label={label} editing={false}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-normal text-muted-foreground">{label}</span>
        <EditButton label={label} onClick={() => setEditing(true)} />
      </div>
      <p className="text-sm text-foreground">{value}</p>
    </FieldCard>
  );
}

function EditableSelect({
  label,
  value,
  options,
  optionLabels,
  onSave,
  saveLabel,
  cancelLabel,
}: EditableFieldProps & {
  value: string;
  options: string[];
  optionLabels?: Record<string, string>;
  onSave: (val: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  function handleCancel() {
    setDraft(value);
    setEditing(false);
  }

  async function handleSave() {
    await onSave(draft);
    setEditing(false);
  }

  if (editing) {
    return (
      <FieldCard label={label} editing>
        <select
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          autoFocus
        >
          {options.map((opt) => (
            <option key={opt} value={opt}>
              {optionLabels?.[opt] ?? opt}
            </option>
          ))}
        </select>
        <SaveCancelButtons
          onSave={handleSave}
          onCancel={handleCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </FieldCard>
    );
  }

  return (
    <FieldCard label={label} editing={false}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-normal text-muted-foreground">{label}</span>
        <EditButton label={label} onClick={() => setEditing(true)} />
      </div>
      {value ? (
        <p className="text-sm text-foreground">{optionLabels?.[value] ?? value}</p>
      ) : (
        <AddValueButton label={label} onClick={() => setEditing(true)} />
      )}
    </FieldCard>
  );
}

function EditableTextarea({
  label,
  value,
  onSave,
  saveLabel,
  cancelLabel,
}: EditableFieldProps & {
  value: string;
  onSave: (val: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  function handleCancel() {
    setDraft(value);
    setEditing(false);
  }

  async function handleSave() {
    await onSave(draft);
    setEditing(false);
  }

  if (editing) {
    return (
      <FieldCard label={label} editing>
        <textarea
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={5}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring resize-y"
          autoFocus
        />
        <SaveCancelButtons
          onSave={handleSave}
          onCancel={handleCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </FieldCard>
    );
  }

  return (
    <FieldCard label={label} editing={false}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-normal text-muted-foreground">{label}</span>
        <EditButton label={label} onClick={() => setEditing(true)} />
      </div>
      {value ? (
        <p className="text-sm text-foreground whitespace-pre-wrap">{value}</p>
      ) : (
        <AddValueButton label={label} onClick={() => setEditing(true)} />
      )}
    </FieldCard>
  );
}

function EditableTags({
  label,
  values,
  onSave,
  saveLabel,
  cancelLabel,
  addTagLabel,
}: EditableFieldProps & {
  values: string[];
  onSave: (val: string[]) => Promise<unknown>;
  addTagLabel: string;
}) {
  const t = useTranslations('onboarding.profile');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(values);
  const [newTag, setNewTag] = useState('');

  function handleRemove(index: number) {
    setDraft(draft.filter((_, i) => i !== index));
  }

  function handleAdd() {
    const trimmed = newTag.trim();
    if (trimmed && !draft.includes(trimmed)) {
      setDraft([...draft, trimmed]);
      setNewTag('');
    }
  }

  function handleCancel() {
    setDraft(values);
    setEditing(false);
  }

  async function handleSave() {
    await onSave(draft);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="space-y-3 border-b border-border pb-3">
        <label className="text-xs font-normal text-muted-foreground">{label}</label>
        <div className="flex flex-wrap gap-2">
          {draft.map((tag, i) => (
            <span
              key={`${tag}-${i}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-muted text-foreground text-sm"
            >
              {tag}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleRemove(i)}
                aria-label={t('removeTag', { tag })}
                className="hover:text-destructive p-0 h-auto"
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              }
            }}
            placeholder={addTagLabel}
            className="flex-1"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={handleAdd}
            disabled={!newTag.trim()}
            aria-label={t('addTagAction')}
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
        <SaveCancelButtons
          onSave={handleSave}
          onCancel={handleCancel}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
        />
      </div>
    );
  }

  return (
    <div className="border-b border-border pb-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-normal text-muted-foreground">{label}</span>
        <EditButton
          label={label}
          onClick={() => {
            setDraft(values);
            setEditing(true);
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {values.length > 0 ? (
          values.map((tag, i) => (
            <span
              key={`${tag}-${i}`}
              className="inline-flex items-center px-2.5 py-1 rounded-lg bg-muted text-foreground text-sm"
            >
              {tag}
            </span>
          ))
        ) : (
          <AddValueButton
            label={label}
            onClick={() => {
              setDraft(values);
              setEditing(true);
            }}
          />
        )}
      </div>
    </div>
  );
}
