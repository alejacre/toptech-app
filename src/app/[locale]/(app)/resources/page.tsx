'use client';

import { createElement, Suspense, useMemo } from 'react';
import { m } from 'framer-motion';
import { useSearchParams } from 'next/navigation';
import { useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../../../convex/_generated/api';

import { getStaggerProps } from '@/lib/constants/animations';
import { categories, CategoryId, getCategoryIcon } from '@/lib/constants/resources';
import { localizeResource } from '@/lib/content/resource-translations';
import { FilterBar } from '@/components/shared/filter-bar';
import { Link, useRouter } from '@/i18n/navigation';

// Phones show these without opening the filter sheet: everything, and the two
// categories with the most material.
const QUICK_CATEGORIES: CategoryId[] = ['all', 'cv', 'guide'];

const GRID = 'grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-3';

/** Reads the category from the URL; an unknown value shows everything. */
function toCategory(value: string | null): CategoryId {
  return categories.find((category) => category.id === value)?.id ?? 'all';
}

function ResourcesSkeleton(): React.ReactNode {
  return (
    <div className={GRID} aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-28 animate-pulse rounded-lg bg-muted" />
      ))}
    </div>
  );
}

function ResourcesContent(): React.ReactNode {
  const t = useTranslations('tools.resources');
  const tCategories = useTranslations('tools.resources.categories');
  const locale = useLocale();
  const activeCategory = toCategory(useSearchParams().get('category'));
  const { replace } = useRouter();

  const storedResources = useQuery(api.resourceFiles.list);
  const resources = useMemo(
    () => storedResources?.map((resource) => localizeResource(resource, locale)),
    [storedResources, locale],
  );

  const inCategory = (id: CategoryId) =>
    (resources ?? []).filter((resource) => id === 'all' || resource.category === id);
  const shown = inCategory(activeCategory);

  return (
    <>
      {/* Category filter */}
      <div className="sticky top-0 z-30 -mx-4 bg-background/95 px-4 py-4 backdrop-blur-sm md:static md:mx-0 md:bg-transparent md:px-0 md:backdrop-blur-none">
        <FilterBar
          items={categories.map((category) => ({
            id: category.id,
            label: tCategories(category.key),
            count: inCategory(category.id).length,
          }))}
          activeId={activeCategory}
          onChange={(id) => replace(id === 'all' ? '/resources' : `/resources?category=${id}`, { scroll: false })}
          quickIds={QUICK_CATEGORIES}
          sheetTitle={t('filterTitle')}
          featureKey="resources"
        />
      </div>

      <section className="pb-20">
        {!resources ? (
          <ResourcesSkeleton />
        ) : shown.length > 0 ? (
          <div className={GRID}>
            {shown.map((resource, index) => (
              <m.div key={resource._id} {...getStaggerProps(index, 0.03)}>
                <Link
                  href={`/resources/${resource.slug}`}
                  className="flex h-full items-start gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-accent/50 md:p-5"
                >
                  {createElement(getCategoryIcon(resource.category), {
                    className: 'mt-0.5 size-5 shrink-0 text-accent-link',
                    'aria-hidden': true,
                  })}
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-bold text-foreground">{resource.title}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{resource.description}</p>
                  </div>
                </Link>
              </m.div>
            ))}
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('empty')}</p>
        )}
      </section>
    </>
  );
}

export default function ResourcesPage(): React.ReactNode {
  const t = useTranslations('tools.resources');

  return (
    <div className="container mx-auto max-w-5xl px-4 py-6 md:py-10">
      <h1 className="font-display text-2xl font-extrabold text-foreground md:text-3xl">{t('title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      <Suspense>
        <ResourcesContent />
      </Suspense>
    </div>
  );
}
