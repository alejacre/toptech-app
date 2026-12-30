'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  RESUME_DOCUMENT_LIMITS as L,
  type ResumeEducation,
} from '../../../../../../../convex/lib/resumeDocumentValidators';
import { ListControls, TextField } from './fields';

interface EducationEditorProps {
  education: ResumeEducation[];
  onChange: (next: ResumeEducation[], editedPath: string) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}

export function EducationEditor({ education, onChange, onMove, onRemove }: EducationEditorProps) {
  const t = useTranslations('tools.resumeBuilder.editor');
  const tf = useTranslations('tools.resumeBuilder.editor.fields');
  const tp = useTranslations('tools.resumeBuilder.editor.placeholders');

  const update = (index: number, field: keyof ResumeEducation, value: string) => {
    onChange(
      education.map((edu, i) => (i === index ? { ...edu, [field]: value } : edu)),
      `education.${index}.${field}`,
    );
  };

  return (
    <div className="space-y-6">
      {education.map((edu, index) => {
        const label = t('educationN', { n: index + 1 });
        return (
          <article key={index} aria-label={label} className="space-y-3 border-b border-border pb-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">{label}</h3>
              <ListControls
                index={index}
                count={education.length}
                onMove={onMove}
                onRemove={onRemove}
                itemLabel={label}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label={tf('degree')}
                value={edu.degree}
                maxLength={L.headerField}
                onChange={(v) => update(index, 'degree', v)}
              />
              <TextField
                label={tf('school')}
                value={edu.school}
                maxLength={L.headerField}
                onChange={(v) => update(index, 'school', v)}
              />
              <TextField
                label={tf('field')}
                value={edu.field ?? ''}
                maxLength={L.headerField}
                onChange={(v) => update(index, 'field', v)}
                className="sm:col-span-2"
              />
              <TextField
                label={tf('startDate')}
                value={edu.startDate ?? ''}
                maxLength={L.date}
                placeholder={tp('startDate')}
                onChange={(v) => update(index, 'startDate', v)}
              />
              <TextField
                label={tf('endDate')}
                value={edu.endDate ?? ''}
                maxLength={L.date}
                onChange={(v) => update(index, 'endDate', v)}
              />
            </div>
          </article>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...education, { school: '', degree: '' }], `education.${education.length}`)}
        disabled={education.length >= L.education}
        className="gap-1.5"
      >
        <Plus className="size-4" />
        {t('addEducation')}
      </Button>
    </div>
  );
}
