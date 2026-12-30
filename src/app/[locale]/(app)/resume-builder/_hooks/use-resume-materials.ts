'use client';

import { useCallback, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { parseCV } from '@/lib/parsers/pdf-parser';
import { readMaterialFile } from '@/lib/resume/cv-intake';
import { checkFile, MATERIAL_FILE_RULE } from '@/lib/utils/upload-rules';
import { useErrorReporter } from '@/hooks/use-error-reporter';

export type MaterialError = { file: string; reason: 'type' | 'size' | 'empty' | 'read' | 'limit' | 'save' };

/** "Mi material": list, add files or a note, remove. Text is read in the browser; only text is saved. */
export function useResumeMaterials(enabled = true) {
  const materials = useQuery(api.resumeMaterials.listMine, enabled ? {} : 'skip');
  const add = useMutation(api.resumeMaterials.add);
  const remove = useMutation(api.resumeMaterials.remove);
  const reportError = useErrorReporter();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<MaterialError[]>([]);

  const save = useCallback(
    async (
      title: string,
      format: 'pdf' | 'docx' | 'md' | 'txt' | 'note',
      text: string,
    ): Promise<MaterialError['reason'] | null> => {
      if (!text.trim()) return 'empty';
      try {
        await add({ title, format, text });
        return null;
      } catch (err) {
        const limit = err instanceof Error && /limit|too long/i.test(err.message);
        if (!limit)
          reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_material_add' });
        return limit ? 'limit' : 'save';
      }
    },
    [add, reportError],
  );

  const addFiles = useCallback(
    async (files: File[]) => {
      setBusy(true);
      const failed: MaterialError[] = [];
      for (const file of files) {
        const check = checkFile(file, MATERIAL_FILE_RULE);
        if (!check.valid) {
          failed.push({ file: file.name, reason: check.reason });
          continue;
        }
        try {
          const read = await readMaterialFile(file, parseCV);
          const reason = await save(read.title, read.format, read.text);
          if (reason) failed.push({ file: file.name, reason });
        } catch {
          failed.push({ file: file.name, reason: 'read' });
        }
      }
      setErrors(failed);
      setBusy(false);
    },
    [save],
  );

  /** Save documents already read (e.g. the extra files read with a CV), without parsing them again. */
  const addRead = useCallback(
    async (
      items: Array<{
        file: string;
        read: { title: string; format: 'pdf' | 'docx' | 'md' | 'txt'; text: string } | null;
      }>,
    ) => {
      setBusy(true);
      const failed: MaterialError[] = [];
      for (const { file, read } of items) {
        const reason = read ? await save(read.title, read.format, read.text) : 'read';
        if (reason) failed.push({ file, reason });
      }
      setErrors(failed);
      setBusy(false);
    },
    [save],
  );

  const addNote = useCallback(
    async (title: string, text: string) => {
      setBusy(true);
      const reason = await save(title, 'note', text);
      setErrors(reason ? [{ file: title, reason }] : []);
      setBusy(false);
      return reason === null;
    },
    [save],
  );

  const removeItem = useCallback(
    async (id: Id<'resumeMaterials'>) => {
      try {
        await remove({ id });
      } catch (err) {
        reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_material_remove' });
      }
    },
    [remove, reportError],
  );

  return { materials, busy, errors, addFiles, addRead, addNote, removeItem, clearErrors: () => setErrors([]) };
}
