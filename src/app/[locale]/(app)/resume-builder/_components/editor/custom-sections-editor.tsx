'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  RESUME_DOCUMENT_LIMITS as L,
  type ResumeCustomSection,
} from '../../../../../../../convex/lib/resumeDocumentValidators';
import { ListControls, StringListEditor, TextField } from './fields';

interface CustomSectionsEditorProps {
  sections: ResumeCustomSection[];
  onChange: (next: ResumeCustomSection[], editedPath: string) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onMoveItem: (sectionIndex: number, from: number, to: number) => void;
  onRemoveItem: (sectionIndex: number, index: number) => void;
  onAssistItem?: (sectionIndex: number, index: number) => void;
  assistDisabled?: boolean;
}

export function CustomSectionsEditor({
  sections,
  onChange,
  onMove,
  onRemove,
  onMoveItem,
  onRemoveItem,
  onAssistItem,
  assistDisabled,
}: CustomSectionsEditorProps) {
  const t = useTranslations('tools.resumeBuilder.editor');
  const tf = useTranslations('tools.resumeBuilder.editor.fields');

  return (
    <div className="space-y-6">
      {sections.map((section, index) => {
        const label = section.title || t('sectionN', { n: index + 1 });
        return (
          <article key={index} aria-label={label} className="space-y-3 border-b border-border pb-6">
            <div className="flex items-start gap-2">
              <TextField
                label={tf('sectionTitle')}
                value={section.title}
                maxLength={L.headerField}
                onChange={(v) =>
                  onChange(
                    sections.map((s, i) => (i === index ? { ...s, title: v } : s)),
                    `customSections.${index}.title`,
                  )
                }
                className="flex-1"
              />
              <div className="pt-7">
                <ListControls
                  index={index}
                  count={sections.length}
                  onMove={onMove}
                  onRemove={onRemove}
                  itemLabel={label}
                />
              </div>
            </div>
            <StringListEditor
              items={section.items}
              onChangeItem={(j, v) =>
                onChange(
                  sections.map((s, i) =>
                    i === index ? { ...s, items: s.items.map((it, k) => (k === j ? v : it)) } : s,
                  ),
                  `customSections.${index}.items.${j}`,
                )
              }
              onAdd={() =>
                onChange(
                  sections.map((s, i) => (i === index ? { ...s, items: [...s.items, ''] } : s)),
                  `customSections.${index}.items.${section.items.length}`,
                )
              }
              onMove={(from, to) => onMoveItem(index, from, to)}
              onRemove={(j) => onRemoveItem(index, j)}
              itemLabel={tf('item')}
              maxLength={L.bullet}
              maxItems={L.customItems}
              addLabel={t('addItem')}
              multiline
              onAssist={onAssistItem ? (j) => onAssistItem(index, j) : undefined}
              assistDisabled={assistDisabled}
            />
          </article>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...sections, { title: '', items: [''] }], `customSections.${sections.length}`)}
        disabled={sections.length >= L.customSections}
        className="gap-1.5"
      >
        <Plus className="size-4" />
        {t('addSection')}
      </Button>
    </div>
  );
}
