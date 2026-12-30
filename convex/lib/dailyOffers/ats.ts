/**
 * Readers for the public job-board feeds of the ATS providers TOPTECH may use
 * (terms reviewed in docs/job-sources-research.md). Each reader turns one
 * employer's feed into normalized postings; nothing here applies or writes to
 * the provider. Hosts are fixed per provider and board slugs are validated, so
 * a source entry can never point the fetch somewhere else.
 */

export type AtsProvider = 'greenhouse' | 'lever' | 'ashby';
export type PostingWorkMode = 'remote' | 'hybrid' | 'onsite';

export interface JobSource {
  provider: AtsProvider;
  /** The employer's public board slug on the provider. */
  board: string;
  /** Display name; the feeds do not always carry it. */
  company: string;
}

export interface ParsedPosting {
  externalId: string;
  title: string;
  location: string | undefined;
  workMode: PostingWorkMode | undefined;
  /** The employer's own posting page: the user applies there. */
  applyUrl: string;
  postedAt: number | undefined;
  description: string;
}

export const MAX_DESCRIPTION_CHARS = 12_000;
const MAX_TITLE_CHARS = 200;
const MAX_LOCATION_CHARS = 200;
const MAX_URL_CHARS = 2_048;
const BOARD_SLUG = /^[a-z0-9][a-z0-9_-]{0,79}$/i;

export function feedUrl({ provider, board }: JobSource): string {
  if (!BOARD_SLUG.test(board)) throw new Error(`Invalid board slug: ${board}`);
  switch (provider) {
    case 'greenhouse':
      return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`;
    case 'lever':
      return `https://api.lever.co/v0/postings/${board}?mode=json`;
    case 'ashby':
      return `https://api.ashbyhq.com/posting-api/job-board/${board}`;
  }
}

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : undefined;
const id = (value: unknown): string | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value);
const time = (value: unknown): number | undefined => {
  const ms = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : undefined;
};
/** An https link the tracker will accept (jobApplicationValidation: length, no credentials). */
const httpsUrl = (value: unknown): string | undefined => {
  const raw = text(value);
  if (!raw || raw.length > MAX_URL_CHARS) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? raw : undefined;
  } catch {
    return undefined;
  }
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name]);
}

/** Greenhouse escapes its HTML once: decode, drop tags, decode the text. */
function htmlToText(html: string): string {
  const markup = decodeEntities(html);
  const plain = markup
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return tidy(decodeEntities(plain));
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const INTERNATIONAL_PHONE = /\+\d{1,3}(?:[\s.-]?\d){8,12}/g;
const SPANISH_PHONE = /\b[6789]\d{2}(?:[\s.-]?\d{2,3}){2,3}\b/g;

/** Plain text with recruiters' contact details removed (GDPR). */
function tidy(value: string): string {
  return value
    .replace(EMAIL, '')
    .replace(INTERNATIONAL_PHONE, '')
    .replace(SPANISH_PHONE, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_DESCRIPTION_CHARS);
}

function workModeOf(value: unknown): PostingWorkMode | undefined {
  const raw = text(value)?.toLowerCase();
  if (!raw) return undefined;
  if (raw.includes('remote')) return 'remote';
  if (raw.includes('hybrid')) return 'hybrid';
  if (raw.includes('on-site') || raw.includes('onsite') || raw.includes('office')) return 'onsite';
  return undefined;
}

function posting(fields: {
  externalId: string | undefined;
  title: string | undefined;
  location: string | undefined;
  workMode: PostingWorkMode | undefined;
  applyUrl: string | undefined;
  postedAt: number | undefined;
  description: string;
}): ParsedPosting | null {
  const { externalId, title, applyUrl } = fields;
  if (!externalId || !title || !applyUrl) return null;
  return {
    ...fields,
    externalId,
    title: title.slice(0, MAX_TITLE_CHARS),
    location: fields.location?.slice(0, MAX_LOCATION_CHARS),
    applyUrl,
  };
}

function jobsArray(feed: unknown): unknown[] {
  if (isRecord(feed) && Array.isArray(feed.jobs)) return feed.jobs;
  throw new Error('Unexpected feed shape');
}

function greenhouse(feed: unknown): (ParsedPosting | null)[] {
  const jobs = jobsArray(feed);
  return jobs.filter(isRecord).map((job) =>
    posting({
      externalId: id(job.id),
      title: text(job.title),
      location: isRecord(job.location) ? text(job.location.name) : undefined,
      workMode: undefined,
      applyUrl: httpsUrl(job.absolute_url),
      postedAt: time(job.first_published),
      description: typeof job.content === 'string' ? htmlToText(job.content) : '',
    }),
  );
}

function lever(feed: unknown): (ParsedPosting | null)[] {
  if (!Array.isArray(feed)) throw new Error('Unexpected feed shape');
  const jobs: unknown[] = feed;
  return jobs.filter(isRecord).map((job) => {
    const categories = isRecord(job.categories) ? job.categories : {};
    const all = Array.isArray(categories.allLocations) ? categories.allLocations.map(text).filter(Boolean) : [];
    const parts = [job.descriptionPlain, job.additionalPlain].filter((p): p is string => typeof p === 'string');
    return posting({
      externalId: id(job.id),
      title: text(job.text),
      location: all.length > 0 ? all.join(' · ') : text(categories.location),
      workMode: workModeOf(job.workplaceType),
      applyUrl: httpsUrl(job.hostedUrl),
      postedAt: time(job.createdAt),
      description: tidy(parts.map((p) => p.trim()).join('\n\n')),
    });
  });
}

function ashby(feed: unknown): (ParsedPosting | null)[] {
  const jobs = jobsArray(feed);
  return jobs
    .filter(isRecord)
    .filter((job) => job.isListed !== false)
    .map((job) =>
      posting({
        externalId: id(job.id),
        title: text(job.title),
        location: text(job.location),
        workMode: job.isRemote === true ? 'remote' : workModeOf(job.workplaceType),
        applyUrl: httpsUrl(job.jobUrl),
        postedAt: time(job.publishedAt),
        description: typeof job.descriptionPlain === 'string' ? tidy(job.descriptionPlain) : '',
      }),
    );
}

const READERS: Record<AtsProvider, (feed: unknown) => (ParsedPosting | null)[]> = { greenhouse, lever, ashby };

/** Throws on an unexpected shape, so a broken feed never closes the employer's open ads. */
export function parseFeed(source: JobSource, feed: unknown): ParsedPosting[] {
  return READERS[source.provider](feed).filter((p): p is ParsedPosting => p !== null);
}
