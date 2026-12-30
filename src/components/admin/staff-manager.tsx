'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AnimatePresence } from 'framer-motion';
import { useQuery, useMutation } from 'convex/react';
import { Plus, Trash2, Edit2, Quote, Eye, EyeOff, MoreHorizontal } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Id } from '../../../convex/_generated/dataModel';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { EmptyState } from '@/components/shared/empty-state';
import { Spinner } from '@/components/shared/spinner';
import { AdminNotice } from './admin-notice';
import { AdminSectionHeader } from './admin-section-tabs';
import { AdminListSkeleton } from './admin-list-skeleton';
import { MetaLine } from './meta-line';
import { StatusPill } from './status-pill';

interface StaffForm {
  quote: string;
  name: string;
  role: string;
  company: string;
  image: string;
}

const EMPTY_FORM: StaffForm = { quote: '', name: '', role: '', company: '', image: '' };

const STAFF_TEXT_FIELDS = [
  { field: 'name', required: true },
  { field: 'role', required: true },
  { field: 'company', required: false },
  { field: 'image', required: false },
] as const;

type FeedbackKey = 'updated' | 'added' | 'deleted' | 'saveFailed' | 'deleteFailed' | 'updateFailed';

export function StaffManager() {
  const t = useTranslations('admin.staff');
  const staff = useQuery(api.staff.list);
  const createStaff = useMutation(api.staff.create);
  const updateStaff = useMutation(api.staff.update);
  const removeStaff = useMutation(api.staff.remove);

  const [form, setForm] = useState<StaffForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<Id<'staff'> | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; key: FeedbackKey } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: Id<'staff'>; name: string } | null>(null);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!form.quote || !form.name || !form.role) return;

    setSaving(true);
    setMessage(null);

    try {
      const staffData = { ...form, company: form.company || undefined, image: form.image || undefined };

      if (editingId) {
        // Visibility is toggled from the row, so an edit keeps it as it is; an emptied field is cleared (null).
        await updateStaff({ id: editingId, ...form, company: form.company || null, image: form.image || null });
        setMessage({ type: 'success', key: 'updated' });
      } else {
        // New testimonials go live; hide one from its row.
        await createStaff({ ...staffData, isActive: true });
        setMessage({ type: 'success', key: 'added' });
      }

      setSheetOpen(false);
    } catch {
      setMessage({ type: 'error', key: 'saveFailed' });
    } finally {
      setSaving(false);
    }
  }

  function openNew(): void {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setMessage(null);
    setSheetOpen(true);
  }

  function handleEdit(item: NonNullable<typeof staff>[number]): void {
    setForm({
      quote: item.quote,
      name: item.name,
      role: item.role,
      company: item.company ?? '',
      image: item.image ?? '',
    });
    setEditingId(item._id);
    setMessage(null);
    setSheetOpen(true);
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDelete) return;

    try {
      await removeStaff({ id: pendingDelete.id });
      setMessage({ type: 'success', key: 'deleted' });
    } catch {
      setMessage({ type: 'error', key: 'deleteFailed' });
    }
  }

  async function handleToggleActive(id: Id<'staff'>, current: boolean): Promise<void> {
    try {
      await updateStaff({ id, isActive: !current });
    } catch {
      setMessage({ type: 'error', key: 'updateFailed' });
    }
  }

  return (
    <>
      <AdminSectionHeader
        section="content"
        actions={
          <Button onClick={openNew}>
            <Plus />
            {t('addButton')}
          </Button>
        }
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={t('delete.title')}
        description={pendingDelete ? t('delete.description', { name: pendingDelete.name }) : ''}
        onConfirm={handleConfirmDelete}
      />

      <AnimatePresence>
        {message && !sheetOpen && (
          <AdminNotice type={message.type} role="status" className="mb-4">
            {t(`feedback.${message.key}`)}
          </AdminNotice>
        )}
      </AnimatePresence>

      <DetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title={editingId ? t('form.editTitle') : t('form.newTitle')}
        className="sm:mx-auto sm:max-w-lg"
      >
        <form onSubmit={handleSubmit} className="grid gap-3">
          <label className="grid gap-1.5 text-sm text-foreground">
            {t('form.quote')}
            <Textarea
              size="sm"
              name="quote"
              value={form.quote}
              onChange={(e) => setForm((f) => ({ ...f, quote: e.target.value }))}
              rows={4}
              className="min-h-0 resize-none"
              required
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {STAFF_TEXT_FIELDS.map(({ field, required }) => (
              <label key={field} className="grid gap-1.5 text-sm text-foreground">
                {t(`form.${field}`)}
                <Input
                  size="sm"
                  name={field}
                  type="text"
                  // Text, not url: relative paths such as /images/staff/ana.webp must save.
                  inputMode={field === 'image' ? 'url' : undefined}
                  value={form[field]}
                  onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
                  required={required}
                />
              </label>
            ))}
          </div>
          {message?.type === 'error' && (
            <AdminNotice type="error" role="alert" size="xs">
              {t(`feedback.${message.key}`)}
            </AdminNotice>
          )}
          <Button type="submit" disabled={saving} className="sm:justify-self-end">
            {saving ? <Spinner size="sm" tone="onAccent" /> : editingId ? t('form.save') : t('form.add')}
          </Button>
        </form>
      </DetailSheet>

      {staff === undefined ? (
        <AdminListSkeleton rows={6} />
      ) : staff.length === 0 ? (
        <EmptyState icon={Quote} message={t('list.empty')} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {staff.map((item) => {
            return (
              <li key={item._id} className="flex items-start gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm text-foreground">&ldquo;{item.quote}&rdquo;</p>
                  <MetaLine
                    className="mt-1"
                    items={[
                      item.name,
                      item.role,
                      item.company,
                      !item.isActive && <StatusPill tone="warning">{t('list.hidden')}</StatusPill>,
                    ]}
                  />
                </div>
                {/* Non-modal: a modal menu that opens the confirm dialog leaves the page inert. */}
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={t('list.actions')}
                      title={t('list.actions')}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => handleEdit(item)} className="gap-2">
                      <Edit2 className="size-4" aria-hidden="true" />
                      {t('list.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void handleToggleActive(item._id, item.isActive)}
                      className="gap-2"
                    >
                      {item.isActive ? (
                        <EyeOff className="size-4" aria-hidden="true" />
                      ) : (
                        <Eye className="size-4" aria-hidden="true" />
                      )}
                      {item.isActive ? t('list.hide') : t('list.show')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setPendingDelete({ id: item._id, name: item.name })}
                      className="gap-2 text-destructive focus:text-destructive"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      {t('list.delete')}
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
