'use client';

import { useCallback, useState } from 'react';
import type { Doc } from '../../../../../../convex/_generated/dataModel';
import {
  resumeDocumentContentOf,
  type ResumeDocumentContent,
  type ResumeHeader,
} from '../../../../../../convex/lib/resumeDocumentValidators';
import { markEdited, removeListPaths, swapListPaths } from '@/lib/resume/edited-paths';
import { sectionOfPath, setTextAtPath } from '@/lib/resume/document-paths';
import { useDocumentAutosave } from './use-document-autosave';

export type StringListKey = 'skills' | 'languages' | 'certifications';

export function swap<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/**
 * The editable state of one document, shared by the studio's editor, preview
 * and review. Local state is authoritative; each change is queued for autosave
 * with only the touched section in the patch and the edited-path set kept
 * coherent through reorders and removals.
 */
export function useResumeEditorState(doc: Doc<'resumeDocuments'>) {
  const [content, setContent] = useState<ResumeDocumentContent>(() => resumeDocumentContentOf(doc));
  const [editedPaths, setEditedPaths] = useState<string[]>(doc.userEditedPaths);
  const autosave = useDocumentAutosave(doc._id);

  // A write from outside this editor (the assistant, the MCP, another tab) arrives as a newer
  // `updatedAt`. Adopt it once nothing local is waiting to save; otherwise the next autosave
  // would send stale sections over it.
  const [syncedAt, setSyncedAt] = useState(doc.updatedAt);
  const nothingPending = autosave.state === 'idle' || autosave.state === 'saved';
  if (doc.updatedAt !== syncedAt && nothingPending) {
    setSyncedAt(doc.updatedAt);
    setContent(resumeDocumentContentOf(doc));
    setEditedPaths(doc.userEditedPaths);
  }

  /** Apply a change to one section and queue it with the resulting path set. */
  const commit = useCallback(
    <K extends keyof ResumeDocumentContent>(key: K, value: ResumeDocumentContent[K], nextPaths: string[]) => {
      setContent((prev) => ({ ...prev, [key]: value }));
      setEditedPaths(nextPaths);
      autosave.queue({ patch: { [key]: value } as Partial<ResumeDocumentContent>, userEditedPaths: nextPaths });
    },
    [autosave],
  );

  /** A user edit: the new text is theirs, so its path (or paths) is marked as edited. */
  const edit = useCallback(
    <K extends keyof ResumeDocumentContent>(key: K, value: ResumeDocumentContent[K], path: string | string[]) =>
      commit(
        key,
        value,
        (Array.isArray(path) ? path : [path]).reduce((paths, p) => markEdited(paths, p), editedPaths),
      ),
    [commit, editedPaths],
  );

  /** Remove item `index` of a list (already filtered in `value`), re-indexing the edit marks. */
  const removeItem = <K extends keyof ResumeDocumentContent>(key: K, value: ResumeDocumentContent[K], index: number) =>
    commit(key, value, removeListPaths(editedPaths, key, index));

  const setHeaderField = (field: keyof ResumeHeader, value: string) =>
    edit('header', { ...content.header, [field]: value || undefined }, `header.${field}`);

  const listOps = (key: StringListKey) => ({
    onChangeItem: (index: number, value: string) =>
      edit(
        key,
        content[key].map((item, i) => (i === index ? value : item)),
        `${key}.${index}`,
      ),
    onAdd: () => edit(key, [...content[key], ''], `${key}.${content[key].length}`),
    onMove: (from: number, to: number) =>
      commit(key, swap(content[key], from, to), swapListPaths(editedPaths, key, from, to)),
    onRemove: (index: number) =>
      commit(
        key,
        content[key].filter((_, i) => i !== index),
        removeListPaths(editedPaths, key, index),
      ),
  });

  /** Add a skill the person confirmed they have (from the offer match); no duplicates. */
  const addSkill = (skill: string) => {
    const value = skill.trim();
    if (!value || content.skills.some((s) => s.toLowerCase() === value.toLowerCase())) return;
    edit('skills', [...content.skills, value], `skills.${content.skills.length}`);
  };

  /**
   * Write an accepted AI proposal at `path` and clear the user-edited marks it
   * replaced: what is in the field now passed the grounding gate. A list target
   * (`experiences.0.bullets`) clears every mark below it.
   */
  const applyProposal = (path: string, text: string): boolean => {
    const next = setTextAtPath(content, path, text);
    if (!next) return false;
    const key = sectionOfPath(path);
    commit(
      key,
      next[key],
      editedPaths.filter((p) => p !== path && !p.startsWith(`${path}.`)),
    );
    return true;
  };

  return {
    content,
    editedPaths,
    commit,
    edit,
    removeItem,
    setHeaderField,
    listOps,
    addSkill,
    applyProposal,
    autosave,
  };
}

export type ResumeEditorState = ReturnType<typeof useResumeEditorState>;
