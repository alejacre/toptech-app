'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  RESUME_DOCUMENT_LIMITS as L,
  type ResumeExperience,
} from '../../../../../../../convex/lib/resumeDocumentValidators';
import { ListControls, StringListEditor, TextField } from './fields';

interface ExperienceEditorProps {
  experiences: ResumeExperience[];
  onChange: (next: ResumeExperience[], editedPath: string) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onMoveBullet: (expIndex: number, from: number, to: number) => void;
  onRemoveBullet: (expIndex: number, index: number) => void;
  onAssistBullet?: (expIndex: number, index: number, action?: string) => void;
  assistActions?: Array<{ id: string; label: string }>;
  /** Rewrite every bullet of one role as achievements in a single assist. */
  onAssistAll?: (expIndex: number) => void;
  assistDisabled?: boolean;
}

export function ExperienceEditor({
  experiences,
  onChange,
  onMove,
  onRemove,
  onMoveBullet,
  onRemoveBullet,
  onAssistBullet,
  assistActions,
  onAssistAll,
  assistDisabled,
}: ExperienceEditorProps) {
  const t = useTranslations('tools.resumeBuilder.editor');
  const tf = useTranslations('tools.resumeBuilder.editor.fields');
  const tp = useTranslations('tools.resumeBuilder.editor.placeholders');
  const tAssist = useTranslations('tools.resumeBuilder.assist');

  const update = (index: number, field: keyof ResumeExperience, value: string) => {
    const next = experiences.map((exp, i) => (i === index ? { ...exp, [field]: value } : exp));
    onChange(next, `experiences.${index}.${field}`);
  };
  const updateBullet = (index: number, bulletIndex: number, value: string) => {
    const next = experiences.map((exp, i) =>
      i === index ? { ...exp, bullets: exp.bullets.map((b, j) => (j === bulletIndex ? value : b)) } : exp,
    );
    onChange(next, `experiences.${index}.bullets.${bulletIndex}`);
  };
  const addBullet = (index: number) => {
    const next = experiences.map((exp, i) => (i === index ? { ...exp, bullets: [...exp.bullets, ''] } : exp));
    onChange(next, `experiences.${index}.bullets.${experiences[index].bullets.length}`);
  };
  const add = () => {
    onChange([...experiences, { company: '', role: '', bullets: [] }], `experiences.${experiences.length}`);
  };

  return (
    <div className="space-y-6">
      {experiences.map((exp, index) => {
        const label = t('experienceN', { n: index + 1 });
        return (
          <article key={index} aria-label={label} className="space-y-3 border-b border-border pb-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">{label}</h3>
              <ListControls
                index={index}
                count={experiences.length}
                onMove={onMove}
                onRemove={onRemove}
                itemLabel={label}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label={tf('role')}
                value={exp.role}
                maxLength={L.headerField}
                dataPath={`experiences.${index}.role`}
                onChange={(v) => update(index, 'role', v)}
              />
              <TextField
                label={tf('company')}
                value={exp.company}
                maxLength={L.headerField}
                onChange={(v) => update(index, 'company', v)}
              />
              <TextField
                label={tf('startDate')}
                value={exp.startDate ?? ''}
                maxLength={L.date}
                placeholder={tp('startDate')}
                dataPath={`experiences.${index}.startDate`}
                onChange={(v) => update(index, 'startDate', v)}
              />
              <TextField
                label={tf('endDate')}
                value={exp.endDate ?? ''}
                maxLength={L.date}
                placeholder={tp('endDate')}
                dataPath={`experiences.${index}.endDate`}
                onChange={(v) => update(index, 'endDate', v)}
              />
              <TextField
                label={tf('expLocation')}
                value={exp.location ?? ''}
                maxLength={L.headerField}
                onChange={(v) => update(index, 'location', v)}
                className="sm:col-span-2"
              />
            </div>
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-normal text-foreground">{tf('bullets')}</p>
                {onAssistAll && exp.bullets.some((b) => b.trim()) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="gap-1.5 text-accent-link"
                    disabled={assistDisabled}
                    onClick={() => onAssistAll(index)}
                  >
                    {tAssist('achievementsAll')}
                  </Button>
                )}
              </div>
              <StringListEditor
                items={exp.bullets}
                onChangeItem={(j, v) => updateBullet(index, j, v)}
                onAdd={() => addBullet(index)}
                onMove={(from, to) => onMoveBullet(index, from, to)}
                onRemove={(j) => onRemoveBullet(index, j)}
                itemLabel={tf('bullet')}
                placeholder={tp('bullet')}
                maxLength={L.bullet}
                maxItems={L.bulletsPerExperience}
                addLabel={t('addBullet')}
                multiline
                onAssist={onAssistBullet ? (j, action) => onAssistBullet(index, j, action) : undefined}
                assistActions={assistActions}
                assistDisabled={assistDisabled}
                dataPathPrefix={`experiences.${index}.bullets`}
              />
            </div>
          </article>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={add}
        disabled={experiences.length >= L.experiences}
        className="gap-1.5"
      >
        <Plus className="size-4" />
        {t('addExperience')}
      </Button>
    </div>
  );
}
