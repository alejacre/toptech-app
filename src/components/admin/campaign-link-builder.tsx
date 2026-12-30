'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';
import {
  buildCampaignLink,
  CAMPAIGN_LINK_MEDIUMS,
  CAMPAIGN_LINK_SOURCES,
  campaignLabel,
  campaignLinkProblem,
  inferCampaignMedium,
  type CampaignLinkMedium,
  type CampaignLinkPath,
  type CampaignLinkSource,
} from '@/lib/admin/campaign-link';
import { SegmentedControl } from './segmented-control';

const OTHER_SOURCE = 'other';
type SourceChoice = CampaignLinkSource | typeof OTHER_SOURCE;
/** The medium preselected for a source: the one it implies, a post for any other. */
const defaultMedium = (source: SourceChoice): CampaignLinkMedium => inferCampaignMedium(source) ?? 'social';

const PAGE_KEYS: Record<CampaignLinkPath, string> = {
  '/': 'home',
  '/diagnostico': 'diagnostico',
  '/pricing': 'pricing',
};

/**
 * The link maker under the campaigns table: pick where the link goes and how
 * (the medium is preselected from the source and can be changed, e.g. to an
 * ad), name the campaign and the page, copy a `utm_*` link. Same helper as
 * the MCP `create_campaign_link` tool, so the campaigns table groups the
 * signups under exactly these labels. `paths` are the landing pages live in
 * this deployment (`enabledCampaignLinkPaths`, read on the server).
 */
export function CampaignLinkBuilder({ paths }: { paths: readonly CampaignLinkPath[] }) {
  const t = useTranslations('admin.campaignLink');
  const titleId = useId();
  const resultId = useId();
  const [source, setSource] = useState<SourceChoice>('linkedin');
  const [customSource, setCustomSource] = useState('');
  const [medium, setMedium] = useState<CampaignLinkMedium>(() => defaultMedium('linkedin'));
  const [campaign, setCampaign] = useState('');
  const [path, setPath] = useState<CampaignLinkPath>('/');
  const { copied, copy } = useCopyFeedback<string>();

  const isOther = source === OTHER_SOURCE;
  const input = { source: isOther ? customSource : source, medium, campaign, path, paths };
  const url = buildCampaignLink(input);
  // What the link still needs: an "other" source first, then the campaign name; or a label that is not an address.
  const missingKey =
    isOther && !campaignLabel(customSource)
      ? 'missingSource'
      : campaignLinkProblem(input) === 'email'
        ? 'emailLabel'
        : 'missing';
  // Keyed on the link, so changing anything after copying drops the check.
  const isCopied = url !== null && copied === url;

  const chooseSource = (next: SourceChoice) => {
    setSource(next);
    setMedium(defaultMedium(next));
  };

  return (
    <div role="group" aria-labelledby={titleId} className="grid gap-3 border-t border-border p-4">
      <h3 id={titleId} className="text-sm font-bold text-foreground">
        {t('title')}
      </h3>
      <SegmentedControl
        variant="chips"
        aria-label={t('source')}
        value={source}
        onChange={chooseSource}
        options={[
          ...CAMPAIGN_LINK_SOURCES.map((value) => ({ value, label: t(`sources.${value}`) })),
          { value: OTHER_SOURCE, label: t('otherSource') },
        ]}
      />
      {isOther && (
        <Input
          size="sm"
          aria-label={t('customSource')}
          value={customSource}
          onChange={(event) => setCustomSource(event.target.value)}
          placeholder={t('customSourcePlaceholder')}
          maxLength={100}
          autoComplete="off"
        />
      )}
      <div className="grid gap-2 sm:grid-cols-[1fr_10rem_10rem]">
        <Input
          size="sm"
          aria-label={t('campaign')}
          value={campaign}
          onChange={(event) => setCampaign(event.target.value)}
          placeholder={t('campaignPlaceholder')}
          maxLength={100}
          autoComplete="off"
        />
        <NativeSelect
          size="sm"
          aria-label={t('medium')}
          value={medium}
          onChange={(event) => setMedium(event.target.value as CampaignLinkMedium)}
        >
          {CAMPAIGN_LINK_MEDIUMS.map((value) => (
            <option key={value} value={value}>
              {t(`mediums.${value}`)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          size="sm"
          aria-label={t('page')}
          value={path}
          onChange={(event) => setPath(event.target.value as CampaignLinkPath)}
        >
          {paths.map((value) => (
            <option key={value} value={value}>
              {t(`pages.${PAGE_KEYS[value]}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex items-center gap-3">
        {/* Plain text, selectable in one click; not a live region, so typing is not read out on every key. */}
        <p
          id={resultId}
          className={
            url
              ? 'min-w-0 flex-1 font-mono text-xs break-all text-foreground select-all'
              : 'min-w-0 flex-1 text-xs text-muted-foreground'
          }
        >
          {url ?? t(missingKey)}
        </p>
        <Button
          className="shrink-0"
          disabled={url === null}
          aria-describedby={resultId}
          onClick={() => url && copy(url, url)}
        >
          {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {isCopied ? t('copied') : t('copy')}
        </Button>
        {/* Only the copy is announced. */}
        <span role="status" className="sr-only">
          {isCopied ? t('copied') : ''}
        </span>
      </div>
    </div>
  );
}
