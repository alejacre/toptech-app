'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/select';
import type { ResumeDocumentContent } from '../../../../../../convex/lib/resumeDocumentValidators';
import { getTextAtPath } from '@/lib/resume/document-paths';
import {
  classifyQuickWin,
  quickWinTargetOptions,
  suggestQuickWinTarget,
  type QuickWinTargetOption,
  type RoastQuickWin,
} from '@/lib/resume/quick-win-target';

export type { RoastQuickWin } from '@/lib/resume/quick-win-target';

interface RoastImprovementsProps {
  quickWins: RoastQuickWin[];
  content: ResumeDocumentContent;
  disabled: boolean;
  onPropose: (target: string, currentText: string, instruction: string) => void;
}

function truncate(text: string, max = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * The roast's quick wins as a queue of proposals. Each row targets a field of
 * the document: the one containing the win's `before` text when the roast gave
 * one, otherwise the first field of the section the advice talks about, and the
 * user can always pick another field. Nothing is applied on its own.
 */
export function RoastImprovements({ quickWins, content, disabled, onPropose }: RoastImprovementsProps) {
  const t = useTranslations('tools.resumeBuilder.assist.roast');
  const tSections = useTranslations('tools.resumeBuilder.document.sections');
  const tEditor = useTranslations('tools.resumeBuilder.editor');
  const [done, setDone] = useState<Set<number>>(new Set());
  const [chosen, setChosen] = useState<Record<number, string>>({});

  const options = useMemo(() => quickWinTargetOptions(content), [content]);
  const items = useMemo(
    () =>
      quickWins.map((win) => ({
        win,
        kind: classifyQuickWin(win),
        suggested: suggestQuickWinTarget(content, win),
      })),
    [quickWins, content],
  );

  const optionLabel = (option: QuickWinTargetOption): string => {
    const section =
      option.section === 'experiences'
        ? tEditor('experienceN', { n: (option.group ?? 0) + 1 })
        : option.section === 'custom'
          ? content.customSections[option.group ?? 0]?.title || tSections('custom')
          : tSections(option.section);
    return `${section}: ${option.text ? truncate(option.text) : t('emptyField')}`;
  };

  return (
    <section aria-labelledby="roast-improvements-title" className="space-y-3">
      <div>
        <h2 id="roast-improvements-title" className="font-display text-lg font-bold text-foreground">
          {t('title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ol className="divide-y divide-border">
          {items.map(({ win, kind, suggested }, index) => {
            const target = chosen[index] ?? suggested ?? '';
            const selectId = `roast-win-target-${index}`;
            return (
              <li key={index} className="space-y-2 py-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-normal text-foreground">{win.title || win.action}</p>
                  {win.title && <p className="text-xs text-muted-foreground">{win.action}</p>}
                </div>
                {done.has(index) ? (
                  <span className="inline-flex items-center gap-1 text-xs text-success">
                    <Check className="size-3.5" />
                    {t('done')}
                  </span>
                ) : kind === 'task' ? (
                  // Something to do by hand in the editor (delete, reorder, check):
                  // no field to propose on, so only a way to tick it off.
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">{t('taskHint')}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="gap-1.5"
                      onClick={() => setDone((prev) => new Set(prev).add(index))}
                    >
                      <Check className="size-3.5" />
                      {t('markDone')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <label htmlFor={selectId} className="text-xs text-muted-foreground">
                        {suggested ? t('applyTo') : t('chooseTarget')}
                      </label>
                      <NativeSelect
                        id={selectId}
                        value={target}
                        onChange={(event) => setChosen((prev) => ({ ...prev, [index]: event.target.value }))}
                      >
                        {!suggested && <option value="">{t('chooseTargetPlaceholder')}</option>}
                        {options.map((option) => (
                          <option key={option.path} value={option.path}>
                            {optionLabel(option)}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled || !target}
                      className="gap-1.5"
                      onClick={() => {
                        setDone((prev) => new Set(prev).add(index));
                        onPropose(target, getTextAtPath(content, target) ?? '', `${win.action}\n${win.after}`);
                      }}
                    >
                      {t('propose')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
