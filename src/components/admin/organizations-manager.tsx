'use client';

import { useId, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { Building2, LoaderCircle, Plus } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { ErrorAlert } from '@/components/shared/error-alert';
import { EmptyState } from '@/components/shared/empty-state';
import { InfoTip } from '@/components/ui/info-tip';
import { AdminListSkeleton } from './admin-list-skeleton';
import { AdminNotice } from './admin-notice';
import { AdminSearchInput } from './admin-search-input';
import { AdminSectionHeader } from './admin-section-tabs';
import { MetaLine } from './meta-line';
import { StatusPill } from './status-pill';
import { foldText } from '@/lib/utils/fold-text';

/** Shown from `md` up; on a phone their values sit under the organization name. */
const DESKTOP_CELL = 'hidden md:table-cell';

function slugifyOrganizationName(value: string): string {
  return foldText(value)
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

function rawErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'data' in error) return String(error.data);
  return error instanceof Error ? error.message : '';
}

/** The three fields of a new organization, in a sheet so the list stays first on the page. */
function CreateOrganizationSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (name: string) => void;
}) {
  const t = useTranslations('adminOrganizations');
  const createOrganization = useMutation(api.admin.createOrganization);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ownerEmailId = useId();

  function translateError(caught: unknown): string {
    const message = rawErrorMessage(caught);
    if (message.includes('already exists')) return t('errors.slugExists');
    if (message.includes('must already have')) return t('errors.ownerMissing');
    if (message.includes('Invalid owner email')) return t('errors.invalidEmail');
    if (message.includes('name must be')) return t('errors.invalidName');
    if (message.includes('slug must be')) return t('errors.invalidSlug');
    return t('errors.generic');
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      await createOrganization({ name, slug, ownerEmail });
      onCreated(name.trim());
      setName('');
      setSlug('');
      setOwnerEmail('');
      setSlugEdited(false);
      onOpenChange(false);
    } catch (caught) {
      setError(translateError(caught));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DetailSheet open={open} onOpenChange={onOpenChange} title={t('create.title')} className="sm:mx-auto sm:max-w-lg">
      <form onSubmit={handleSubmit} className="grid gap-4">
        <label className="grid gap-1.5 text-sm font-normal text-foreground">
          {t('fields.name')}
          <Input
            size="sm"
            value={name}
            onChange={(event) => {
              const nextName = event.target.value;
              setName(nextName);
              if (!slugEdited) setSlug(slugifyOrganizationName(nextName));
            }}
            minLength={2}
            maxLength={120}
            placeholder={t('fields.namePlaceholder')}
            required
          />
        </label>
        <label className="grid gap-1.5 text-sm font-normal text-foreground">
          {t('fields.slug')}
          <Input
            size="sm"
            value={slug}
            onChange={(event) => {
              setSlugEdited(true);
              setSlug(event.target.value.toLowerCase());
            }}
            minLength={3}
            maxLength={63}
            pattern="[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?"
            placeholder={t('fields.slugPlaceholder')}
            required
          />
        </label>
        <div className="grid gap-1.5">
          <span className="flex items-center gap-2">
            <label htmlFor={ownerEmailId} className="text-sm font-normal text-foreground">
              {t('fields.ownerEmail')}
            </label>
            <InfoTip text={t('fields.ownerEmailHint')} />
          </span>
          <Input
            id={ownerEmailId}
            size="sm"
            type="email"
            value={ownerEmail}
            onChange={(event) => setOwnerEmail(event.target.value)}
            placeholder={t('fields.ownerEmailPlaceholder')}
            required
          />
        </div>

        {error && <ErrorAlert message={error} className="py-2.5" />}

        <Button type="submit" disabled={isSubmitting} className="sm:justify-self-end">
          {isSubmitting ? <LoaderCircle className="animate-spin" /> : <Plus />}
          {isSubmitting ? t('create.submitting') : t('create.submit')}
        </Button>
      </form>
    </DetailSheet>
  );
}

export function AdminOrganizationsManager() {
  const t = useTranslations('adminOrganizations');
  const locale = useLocale();
  const organizations = useQuery(api.admin.listOrganizations, { limit: 100 });
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const filteredOrganizations = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return organizations ?? [];
    return (organizations ?? []).filter(
      (organization) =>
        organization.name.toLowerCase().includes(needle) ||
        organization.slug.toLowerCase().includes(needle) ||
        organization.owner.email?.toLowerCase().includes(needle),
    );
  }, [organizations, search]);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }),
    [locale],
  );

  return (
    <>
      <AdminSectionHeader
        section="users"
        actions={
          <Button
            onClick={() => {
              setSuccess(null);
              setCreateOpen(true);
            }}
          >
            <Plus />
            {t('create.title')}
          </Button>
        }
      />

      <CreateOrganizationSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(name) => setSuccess(t('feedback.created', { name }))}
      />

      {success && (
        <AdminNotice type="success" role="status" className="mb-4">
          {success}
        </AdminNotice>
      )}

      <section aria-label={t('title')}>
        <AdminSearchInput
          value={search}
          onChange={setSearch}
          label={t('list.search')}
          placeholder={t('list.searchPlaceholder')}
          className="mb-4 sm:w-80"
        />

        {organizations === undefined ? (
          <AdminListSkeleton label={t('list.loading')} rows={4} />
        ) : filteredOrganizations.length === 0 ? (
          <EmptyState icon={Building2} message={search ? t('list.noResults') : t('list.empty')} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.organization')}</TableHead>
                  <TableHead className={DESKTOP_CELL}>{t('columns.owner')}</TableHead>
                  <TableHead className={`${DESKTOP_CELL} text-right`}>{t('columns.members')}</TableHead>
                  <TableHead className={`${DESKTOP_CELL} text-right`}>{t('columns.cohorts')}</TableHead>
                  <TableHead className={DESKTOP_CELL}>{t('columns.created')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredOrganizations.map((organization) => {
                  const members = `${organization.activeMemberCount}${organization.activeMemberCountTruncated ? '+' : ''}`;
                  const cohorts = `${organization.cohortCount}${organization.cohortCountTruncated ? '+' : ''}`;
                  const created = dateFormatter.format(organization.createdAt);
                  return (
                    <TableRow key={organization.id}>
                      <TableCell>
                        <div className="flex items-center gap-2 font-normal text-foreground">
                          {organization.name}
                          {/* Active is the norm, so only the exception gets a pill. */}
                          {organization.status !== 'active' && (
                            <StatusPill tone="neutral" size="xs">
                              {t(`values.${organization.status}`)}
                            </StatusPill>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">{organization.slug}</div>
                        <div className="mt-1 text-xs text-muted-foreground md:hidden">
                          <div className="wrap-anywhere">{organization.owner.email ?? t('values.unknownOwner')}</div>
                          <MetaLine
                            items={[
                              `${t('columns.members')}: ${members}`,
                              `${t('columns.cohorts')}: ${cohorts}`,
                              created,
                            ]}
                          />
                        </div>
                      </TableCell>
                      <TableCell className={DESKTOP_CELL}>
                        <div className="text-foreground">{organization.owner.email ?? t('values.unknownOwner')}</div>
                        {organization.owner.name && (
                          <div className="text-xs text-muted-foreground">{organization.owner.name}</div>
                        )}
                      </TableCell>
                      <TableCell className={`${DESKTOP_CELL} text-right tabular-nums text-foreground`}>
                        {members}
                      </TableCell>
                      <TableCell className={`${DESKTOP_CELL} text-right tabular-nums text-foreground`}>
                        {cohorts}
                      </TableCell>
                      <TableCell className={`${DESKTOP_CELL} whitespace-nowrap text-muted-foreground`}>
                        {created}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  );
}
