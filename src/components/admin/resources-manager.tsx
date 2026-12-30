'use client';

import { createElement, useId, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { Check, Eye, EyeOff, FileText, Hash, Loader2, MoreHorizontal, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { CATEGORY_VALUES, getCategoryIcon, type CategoryId } from '@/lib/constants/resources';
import { getIntlLocale } from '@/lib/utils/locale';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FileUploadZone } from '@/components/shared/file-upload-zone';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorAlert } from '@/components/shared/error-alert';
import { AdminSectionHeader } from './admin-section-tabs';
import { AdminListSkeleton } from './admin-list-skeleton';
import { MetaLine } from './meta-line';
import { StatusPill } from './status-pill';
import { SegmentedControl } from '@/components/admin/segmented-control';
import { foldText } from '@/lib/utils/fold-text';

type AssignableCategory = Exclude<CategoryId, 'all'>;

interface NewResource {
  title: string;
  description: string;
  category: AssignableCategory;
  file: File | null;
  /** `null` while the slug follows the title; a string once the admin edits it. */
  customSlug: string | null;
}

const EMPTY_RESOURCE: NewResource = {
  title: '',
  description: '',
  category: 'guide',
  file: null,
  customSlug: null,
};

/** Categories an admin can assign; `all` is only a public filter. */
const ASSIGNABLE_CATEGORIES = CATEGORY_VALUES.filter((c): c is AssignableCategory => c !== 'all');

type AdminResource = FunctionReturnType<typeof api.resourceFiles.listAdmin>[number];

/** "Guía de CV" -> "guia-de-cv": the URL key of a resource, inferred from its title. */
function slugify(value: string): string {
  return foldText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "Guía_de_CV.pdf" -> "Guía de CV": a starting title when the admin picks the file first. */
function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function LabeledField({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-normal text-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

export function AdminResourcesManager() {
  const t = useTranslations('admin.resources');
  const locale = useLocale();
  const resources = useQuery(api.resourceFiles.listAdmin);
  const updateDownloads = useMutation(api.resourceFiles.updateDownloads);
  const updateFile = useMutation(api.resourceFiles.updateFile);
  const generateUploadUrl = useMutation(api.resourceFiles.generateUploadUrl);
  const createResource = useMutation(api.resourceFiles.createResource);
  const deleteResource = useMutation(api.resourceFiles.deleteResource);
  const toggleVisibility = useMutation(api.resourceFiles.toggleVisibility);

  const [editingDownloads, setEditingDownloads] = useState<AdminResource | null>(null);
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newRes, setNewRes] = useState<NewResource>(EMPTY_RESOURCE);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminResource | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadSlugRef = useRef<string | null>(null);

  const numberFormatter = useMemo(() => new Intl.NumberFormat(getIntlLocale(locale)), [locale]);
  const newSlug = newRes.customSlug ?? slugify(newRes.title);
  const canCreate = !!newRes.file && !!newSlug && !!newRes.title.trim() && !!newRes.description.trim();

  async function uploadFile(file: File): Promise<Id<'_storage'>> {
    const uploadUrl = await generateUploadUrl();
    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!response.ok) throw new Error(t('errors.upload'));
    const { storageId } = (await response.json()) as { storageId: Id<'_storage'> };
    return storageId;
  }

  function openDownloadsEditor(resource: AdminResource): void {
    setEditingDownloads(resource);
    setEditValue(resource.downloads.toString());
  }

  async function handleSaveDownloads(): Promise<void> {
    if (!editingDownloads) return;
    const downloads = parseInt(editValue, 10);
    if (isNaN(downloads) || downloads < 0) return;

    setSaving(true);
    try {
      await updateDownloads({ slug: editingDownloads.slug, downloads });
      setEditingDownloads(null);
    } finally {
      setSaving(false);
    }
  }

  function handleReplaceClick(slug: string): void {
    uploadSlugRef.current = slug;
    setError(null);
    fileInputRef.current?.click();
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    // Capture the target once: the ref can change while the upload is awaited.
    const slug = uploadSlugRef.current;
    if (!file || !slug) return;

    setUploading(slug);
    setError(null);

    try {
      const storageId = await uploadFile(file);
      await updateFile({ slug, fileId: storageId, fileName: file.name });

      setUploaded(slug);
      setTimeout(() => setUploaded(null), 2000);
    } catch {
      setError(t('errors.upload'));
    } finally {
      setUploading(null);
      uploadSlugRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleCreate(): Promise<void> {
    if (!canCreate || !newRes.file) return;

    setCreating(true);
    setError(null);

    try {
      const storageId = await uploadFile(newRes.file);
      await createResource({
        slug: newSlug,
        title: newRes.title.trim(),
        description: newRes.description.trim(),
        category: newRes.category,
        fileId: storageId,
        fileName: newRes.file.name,
      });

      setNewRes(EMPTY_RESOURCE);
      setShowCreate(false);
    } catch (err) {
      // Convex validation messages (e.g. duplicate slug) are actionable for admins, so keep them.
      setError(err instanceof Error && err.message ? err.message : t('errors.create'));
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;

    setDeleting(pendingDelete.slug);
    try {
      await deleteResource({ slug: pendingDelete.slug });
    } catch {
      setError(t('errors.delete'));
    } finally {
      setDeleting(null);
    }
  }

  async function handleToggle(slug: string): Promise<void> {
    setToggling(slug);
    try {
      await toggleVisibility({ slug });
    } catch {
      setError(t('errors.toggle'));
    } finally {
      setToggling(null);
    }
  }

  return (
    <>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('confirmDelete.title')}
        description={pendingDelete ? t('confirmDelete.description', { name: pendingDelete.title }) : ''}
        onConfirm={handleConfirmDelete}
      />
      <AdminSectionHeader
        section="content"
        actions={
          <Button onClick={() => setShowCreate(true)}>
            <Plus className="size-4" />
            {t('actions.new')}
          </Button>
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileChange}
        aria-label={t('aria.uploadFile')}
      />

      {error && !showCreate && <ErrorAlert message={error} className="mb-4" />}

      <DetailSheet
        open={showCreate}
        onOpenChange={(open) => {
          setShowCreate(open);
          if (!open) setError(null);
        }}
        title={t('form.title')}
        className="mx-auto max-w-lg"
      >
        <div className="space-y-4">
          <FileUploadZone
            inputId="new-resource-file"
            accept="*"
            label={t('form.fileLabel')}
            hint={t('form.fileHint')}
            file={newRes.file}
            onFileSelect={(file) =>
              setNewRes((prev) => ({ ...prev, file, title: prev.title || titleFromFileName(file.name) }))
            }
            onFileClear={() => setNewRes((prev) => ({ ...prev, file: null }))}
          />
          <LabeledField label={t('form.titleLabel')}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                value={newRes.title}
                onChange={(e) => setNewRes({ ...newRes, title: e.target.value })}
              />
            )}
          </LabeledField>
          {newRes.customSlug !== null ? (
            <LabeledField label={t('form.slugLabel')}>
              {(id) => (
                <Input
                  id={id}
                  size="sm"
                  value={newRes.customSlug ?? ''}
                  onChange={(e) => setNewRes({ ...newRes, customSlug: e.target.value.trim() })}
                />
              )}
            </LabeledField>
          ) : (
            newSlug && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="truncate">{t('form.slugHint', { slug: newSlug })}</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setNewRes({ ...newRes, customSlug: newSlug })}
                >
                  {t('form.editSlug')}
                </Button>
              </p>
            )
          )}
          <LabeledField label={t('form.descriptionLabel')}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                placeholder={t('form.descriptionPlaceholder')}
                value={newRes.description}
                onChange={(e) => setNewRes({ ...newRes, description: e.target.value })}
              />
            )}
          </LabeledField>
          <div className="space-y-1.5">
            <p className="text-sm font-normal text-foreground">{t('form.categoryLabel')}</p>
            <SegmentedControl<AssignableCategory>
              variant="chips"
              aria-label={t('form.categoryLabel')}
              options={ASSIGNABLE_CATEGORIES.map((c) => ({ value: c, label: t(`categories.${c}`) }))}
              value={newRes.category}
              onChange={(category) => setNewRes({ ...newRes, category })}
            />
          </div>
          {error && <ErrorAlert message={error} />}
          <Button onClick={handleCreate} disabled={creating || !canCreate} className="w-full sm:w-auto">
            {creating ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {t('actions.upload')}
          </Button>
        </div>
      </DetailSheet>

      <DetailSheet
        open={editingDownloads !== null}
        onOpenChange={(open) => !open && setEditingDownloads(null)}
        title={t('actions.editDownloads')}
        className="mx-auto max-w-sm"
      >
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveDownloads();
          }}
        >
          <Input
            size="sm"
            type="number"
            min={0}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            aria-label={t('aria.downloadsInput')}
            className="flex-1"
          />
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t('actions.save')}
          </Button>
        </form>
      </DetailSheet>

      {!resources && <AdminListSkeleton rows={6} label={t('loading')} />}

      {resources && resources.length === 0 && <EmptyState icon={FileText} message={t('empty')} />}

      {resources && resources.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {resources.map((resource) => {
            const isUploading = uploading === resource.slug;
            return (
              <li key={resource._id} className="flex items-center gap-3 px-4 py-3">
                {createElement(getCategoryIcon(resource.category), {
                  className: 'size-5 shrink-0 text-muted-foreground',
                  'aria-hidden': true,
                })}
                <div className="min-w-0 flex-1">
                  {/* Names and identifiers wrap to two lines on phones rather than cutting to one. */}
                  <p className="line-clamp-2 wrap-break-word text-sm text-foreground">
                    {resource.title}
                    {resource.hidden && (
                      <StatusPill tone="warning" className="ml-2">
                        {t('badges.hidden')}
                      </StatusPill>
                    )}
                    {!resource.fileUrl && <span className="ml-2 text-xs text-destructive">{t('badges.noFile')}</span>}
                  </p>
                  <div className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground">
                    {isUploading && <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin" aria-hidden />}
                    {uploaded === resource.slug && (
                      <Check className="mt-0.5 size-3 shrink-0 text-success" aria-hidden />
                    )}
                    <MetaLine items={[resource.slug, resource.fileName]} />
                  </div>
                </div>
                <span className="shrink-0 text-right text-sm tabular-nums text-foreground">
                  {numberFormatter.format(resource.downloads)}{' '}
                  <span className="text-xs text-muted-foreground max-sm:block">{t('downloads')}</span>
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={t('actions.more', { name: resource.title })}
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={uploading !== null}
                      onSelect={() => handleReplaceClick(resource.slug)}
                      className="gap-2"
                    >
                      <Upload className="size-4" />
                      {t('actions.replace')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openDownloadsEditor(resource)} className="gap-2">
                      <Hash className="size-4" />
                      {t('actions.editDownloads')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={toggling === resource.slug}
                      onSelect={() => handleToggle(resource.slug)}
                      className="gap-2"
                    >
                      {resource.hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                      {resource.hidden ? t('actions.show') : t('actions.hide')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={deleting === resource.slug}
                      onSelect={() => setPendingDelete(resource)}
                      className="gap-2 text-destructive"
                    >
                      <Trash2 className="size-4" />
                      {t('actions.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
