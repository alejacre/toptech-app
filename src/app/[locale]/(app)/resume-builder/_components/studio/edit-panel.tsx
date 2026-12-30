'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { RESUME_DOCUMENT_LIMITS as L } from '../../../../../../../convex/lib/resumeDocumentValidators';
import type { ResumeCareerLevel } from '../../../../../../../convex/lib/resumeDocumentValidators';
import { removeListPaths, swapListPaths } from '@/lib/resume/edited-paths';
import { resumeSectionOrder } from '@/lib/resume/section-order';
import { swap, type ResumeEditorState } from '../../_hooks/use-resume-editor-state';
import { LongTextField, StringListEditor, TextField } from '../editor/fields';
import { ExperienceEditor } from '../editor/experience-editor';
import { EducationEditor } from '../editor/education-editor';
import { CustomSectionsEditor } from '../editor/custom-sections-editor';
import type { PreviewSection } from '../cv-preview';

export type BulletAction = 'improve' | 'measurable' | 'shorten' | 'ask';

interface SectionProps {
  id: PreviewSection;
  title: string;
  active: boolean;
  children: React.ReactNode;
}

/** Module-level so React keeps the subtree mounted (and inputs focused) across parent re-renders. */
function Section({ id, title, active, children }: SectionProps) {
  return (
    <section
      id={`section-${id}`}
      aria-labelledby={`section-${id}-title`}
      className={cn(
        'scroll-mt-28 space-y-3 rounded-lg border bg-card p-4 transition-colors md:p-5',
        active ? 'border-accent/50' : 'border-border',
      )}
    >
      <h2
        id={`section-${id}-title`}
        tabIndex={-1}
        className="rounded-md font-display text-lg font-bold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

interface EditPanelProps {
  editor: ResumeEditorState;
  careerLevel?: ResumeCareerLevel;
  activeSection: PreviewSection | null;
  assistDisabled: boolean;
  onAssist: (path: string, action?: BulletAction | 'summary' | 'achievements') => void;
}

/** Every section of the document as editable fields, in the same order as the page. */
export function EditPanel({ editor, careerLevel, activeSection, assistDisabled, onAssist }: EditPanelProps) {
  const t = useTranslations('tools.resumeBuilder.editor');
  const tf = useTranslations('tools.resumeBuilder.editor.fields');
  const tp = useTranslations('tools.resumeBuilder.editor.placeholders');
  const tSections = useTranslations('tools.resumeBuilder.document.sections');
  const tAssist = useTranslations('tools.resumeBuilder.assist');
  const { content, editedPaths, commit, edit, setHeaderField, listOps } = editor;

  const bulletActions = [
    { id: 'ask', label: tAssist('actions.ask') },
    { id: 'improve', label: tAssist('actions.improve') },
    { id: 'measurable', label: tAssist('actions.measurable') },
    { id: 'shorten', label: tAssist('actions.shorten') },
  ];

  const section = (id: PreviewSection, children: React.ReactNode) => (
    <Section
      key={id}
      id={id}
      title={id === 'customSections' ? tSections('custom') : tSections(id)}
      active={activeSection === id}
    >
      {children}
    </Section>
  );

  const bodies = {
    summary: (
      <div className="space-y-2">
        <LongTextField
          label={tf('summary')}
          value={content.summary}
          maxLength={L.summary}
          placeholder={tp('summary')}
          dataPath="summary"
          onChange={(v) => edit('summary', v, 'summary')}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={assistDisabled}
          onClick={() => onAssist('summary', 'summary')}
        >
          {content.summary.trim() ? tAssist('improveSummary') : tAssist('draftSummary')}
        </Button>
      </div>
    ),
    experiences: (
      <ExperienceEditor
        experiences={content.experiences}
        onChange={(next, path) => edit('experiences', next, path)}
        onMove={(from, to) =>
          commit(
            'experiences',
            swap(content.experiences, from, to),
            swapListPaths(editedPaths, 'experiences', from, to),
          )
        }
        onRemove={(index) =>
          commit(
            'experiences',
            content.experiences.filter((_, i) => i !== index),
            removeListPaths(editedPaths, 'experiences', index),
          )
        }
        onMoveBullet={(expIndex, from, to) =>
          commit(
            'experiences',
            content.experiences.map((exp, i) =>
              i === expIndex ? { ...exp, bullets: swap(exp.bullets, from, to) } : exp,
            ),
            swapListPaths(editedPaths, `experiences.${expIndex}.bullets`, from, to),
          )
        }
        onRemoveBullet={(expIndex, index) =>
          commit(
            'experiences',
            content.experiences.map((exp, i) =>
              i === expIndex ? { ...exp, bullets: exp.bullets.filter((_, j) => j !== index) } : exp,
            ),
            removeListPaths(editedPaths, `experiences.${expIndex}.bullets`, index),
          )
        }
        onAssistBullet={(expIndex, index, action) =>
          onAssist(`experiences.${expIndex}.bullets.${index}`, (action as BulletAction | undefined) ?? 'improve')
        }
        onAssistAll={(expIndex) => onAssist(`experiences.${expIndex}.bullets`, 'achievements')}
        assistActions={bulletActions}
        assistDisabled={assistDisabled}
      />
    ),
    education: (
      <EducationEditor
        education={content.education}
        onChange={(next, path) => edit('education', next, path)}
        onMove={(from, to) =>
          commit('education', swap(content.education, from, to), swapListPaths(editedPaths, 'education', from, to))
        }
        onRemove={(index) =>
          commit(
            'education',
            content.education.filter((_, i) => i !== index),
            removeListPaths(editedPaths, 'education', index),
          )
        }
      />
    ),
    skills: (
      <StringListEditor
        {...listOps('skills')}
        items={content.skills}
        itemLabel={tf('skill')}
        placeholder={tp('skill')}
        maxLength={L.listItem}
        maxItems={L.skills}
        addLabel={t('addItem')}
      />
    ),
    languages: (
      <StringListEditor
        {...listOps('languages')}
        items={content.languages}
        itemLabel={tf('language')}
        placeholder={tp('language')}
        maxLength={L.listItem}
        maxItems={L.languages}
        addLabel={t('addItem')}
      />
    ),
    certifications: (
      <StringListEditor
        {...listOps('certifications')}
        items={content.certifications}
        itemLabel={tf('certification')}
        placeholder={tp('certification')}
        maxLength={L.listItem}
        maxItems={L.certifications}
        addLabel={t('addItem')}
      />
    ),
    customSections: (
      <CustomSectionsEditor
        sections={content.customSections}
        onChange={(next, path) => edit('customSections', next, path)}
        onMove={(from, to) =>
          commit(
            'customSections',
            swap(content.customSections, from, to),
            swapListPaths(editedPaths, 'customSections', from, to),
          )
        }
        onRemove={(index) =>
          commit(
            'customSections',
            content.customSections.filter((_, i) => i !== index),
            removeListPaths(editedPaths, 'customSections', index),
          )
        }
        onMoveItem={(sIndex, from, to) =>
          commit(
            'customSections',
            content.customSections.map((s, i) => (i === sIndex ? { ...s, items: swap(s.items, from, to) } : s)),
            swapListPaths(editedPaths, `customSections.${sIndex}.items`, from, to),
          )
        }
        onRemoveItem={(sIndex, index) =>
          commit(
            'customSections',
            content.customSections.map((s, i) =>
              i === sIndex ? { ...s, items: s.items.filter((_, j) => j !== index) } : s,
            ),
            removeListPaths(editedPaths, `customSections.${sIndex}.items`, index),
          )
        }
        onAssistItem={(sIndex, index) => onAssist(`customSections.${sIndex}.items.${index}`, 'improve')}
        assistDisabled={assistDisabled}
      />
    ),
  };

  return (
    <div className="space-y-4">
      {section(
        'header',
        <div className="grid gap-3 sm:grid-cols-2">
          {(['name', 'headline', 'email', 'phone', 'location', 'linkedin', 'website'] as const).map((field) => (
            <TextField
              key={field}
              label={tf(field)}
              type={field === 'email' ? 'email' : field === 'phone' ? 'tel' : undefined}
              value={content.header[field] ?? ''}
              maxLength={L.headerField}
              dataPath={`header.${field}`}
              onChange={(v) => setHeaderField(field, v)}
              className={field === 'website' ? 'sm:col-span-2' : undefined}
            />
          ))}
        </div>,
      )}
      {resumeSectionOrder(careerLevel).map((id) => section(id, bodies[id]))}
    </div>
  );
}
