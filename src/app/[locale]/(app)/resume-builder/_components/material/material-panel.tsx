'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getIntlLocale } from '@/lib/utils/locale';
import { RESUME_MATERIAL_LIMITS as L } from '../../../../../../../convex/lib/resumeDocumentValidators';
import { useResumeMaterials } from '../../_hooks/use-resume-materials';
import { acceptAttribute, MATERIAL_FILE_RULE } from '@/lib/utils/upload-rules';

/**
 * "Mi material": the person's own documents the AI may draw facts from (old
 * CVs, project write-ups, READMEs, reviews, notes). Kept in the account for
 * every CV; text only, read in the browser.
 */
export function MaterialPanel() {
  const t = useTranslations('tools.resumeBuilder.material');
  const locale = useLocale();
  const fileId = useId();
  const titleId = useId();
  const noteId = useId();
  const { materials, busy, errors, addFiles, addNote, removeItem } = useResumeMaterials();
  const [noteTitle, setNoteTitle] = useState('');
  const [note, setNote] = useState('');
  const used = (materials ?? []).reduce((sum, m) => sum + m.chars, 0);
  const full = (materials?.length ?? 0) >= L.items || used >= L.totalChars;
  const dateFormat = new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-foreground">{t('intro')}</p>
        <p className="text-xs text-muted-foreground">{t('privacy')}</p>
      </div>

      <label
        htmlFor={fileId}
        aria-disabled={full || busy}
        className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-accent/50 bg-accent/5 p-4 text-center text-sm hover:bg-accent/10 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin text-accent-link" />
        ) : (
          <Upload className="size-5 text-accent-link" />
        )}
        <span className="font-bold text-foreground">{busy ? t('reading') : t('upload')}</span>
        <span className="text-xs text-muted-foreground">{t('uploadHint')}</span>
        <input
          id={fileId}
          type="file"
          multiple
          disabled={full || busy}
          accept={acceptAttribute(MATERIAL_FILE_RULE)}
          className="sr-only"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length) void addFiles(files);
          }}
        />
      </label>

      {errors.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {errors.map((error) => (
            <li key={`${error.file}-${error.reason}`}>{t(`errors.${error.reason}`, { file: error.file })}</li>
          ))}
        </ul>
      )}

      <details className="rounded-lg border border-border bg-card px-3">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-bold text-foreground">
          {t('noteTitle')}
        </summary>
        <form
          className="space-y-2 pb-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await addNote(noteTitle.trim() || t('noteDefaultTitle'), note)) {
              setNote('');
              setNoteTitle('');
            }
          }}
        >
          <label htmlFor={titleId} className="text-xs font-bold text-foreground">
            {t('noteName')}
          </label>
          <Input
            id={titleId}
            value={noteTitle}
            maxLength={L.title}
            placeholder={t('noteNamePlaceholder')}
            onChange={(e) => setNoteTitle(e.target.value)}
          />
          <label htmlFor={noteId} className="text-xs font-bold text-foreground">
            {t('noteText')}
          </label>
          <Textarea
            id={noteId}
            rows={5}
            value={note}
            maxLength={L.chars}
            placeholder={t('notePlaceholder')}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={busy || full || !note.trim()}>
            {t('noteSave')}
          </Button>
        </form>
      </details>

      {materials === undefined ? (
        <div className="h-16 animate-pulse rounded-lg bg-muted" aria-hidden />
      ) : materials.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="space-y-2">
          {materials.map((item) => (
            <li key={item.id} className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-foreground">{item.title}</p>
                <p className="line-clamp-2 text-xs text-muted-foreground">{item.preview}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{dateFormat.format(item.createdAt)}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('remove', { title: item.title })}
                onClick={() => void removeItem(item.id)}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {t('usage', { count: materials?.length ?? 0, max: L.items, chars: used, maxChars: L.totalChars })}
      </p>
    </div>
  );
}
