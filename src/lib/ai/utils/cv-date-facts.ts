import { foldText } from '../../utils/fold-text';
type CvDateRelation = 'past' | 'current' | 'future';

export interface CvDateMention {
  raw: string;
  year: number;
  month?: number;
  day?: number;
  relation: CvDateRelation;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  janvier: 1,
  gennaio: 1,
  ene: 1,
  enero: 1,
  feb: 2,
  february: 2,
  fev: 2,
  fevr: 2,
  fevrier: 2,
  febbraio: 2,
  febrero: 2,
  mar: 3,
  march: 3,
  mars: 3,
  marzo: 3,
  apr: 4,
  april: 4,
  avril: 4,
  aprile: 4,
  abr: 4,
  abril: 4,
  may: 5,
  mai: 5,
  mag: 5,
  maggio: 5,
  mayo: 5,
  jun: 6,
  june: 6,
  juin: 6,
  giu: 6,
  giugno: 6,
  junio: 6,
  jul: 7,
  july: 7,
  juillet: 7,
  lug: 7,
  luglio: 7,
  julio: 7,
  aug: 8,
  august: 8,
  aout: 8,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  september: 9,
  septembre: 9,
  settembre: 9,
  set: 9,
  setiembre: 9,
  septiembre: 9,
  oct: 10,
  october: 10,
  octobre: 10,
  ottobre: 10,
  octubre: 10,
  nov: 11,
  november: 11,
  novembre: 11,
  noviembre: 11,
  dec: 12,
  december: 12,
  decembre: 12,
  dic: 12,
  dicembre: 12,
  diciembre: 12,
};

function normalizeMonth(value: string): string {
  return foldText(value).replace(/\./g, '');
}

function classifyDate(
  year: number,
  month: number | undefined,
  day: number | undefined,
  referenceDate: Date,
): CvDateRelation {
  const referenceYear = referenceDate.getFullYear();
  const referenceMonth = referenceDate.getMonth() + 1;
  const referenceDay = referenceDate.getDate();

  if (year !== referenceYear) return year < referenceYear ? 'past' : 'future';
  if (month === undefined) return 'current';
  if (month !== referenceMonth) return month < referenceMonth ? 'past' : 'future';
  if (day === undefined || day === referenceDay) return 'current';
  return day < referenceDay ? 'past' : 'future';
}

function addMention(
  mentions: CvDateMention[],
  seen: Set<string>,
  raw: string,
  year: number,
  referenceDate: Date,
  month?: number,
  day?: number,
): void {
  const normalizedRaw = raw.trim();
  const key = normalizedRaw.toLocaleLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  mentions.push({
    raw: normalizedRaw,
    year,
    ...(month !== undefined && { month }),
    ...(day !== undefined && { day }),
    relation: classifyDate(year, month, day, referenceDate),
  });
}

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(year, month, 0).getDate();
}

const EXPLICIT_DATE_TOKEN_PATTERN =
  /\b(?:(?:19|20)\d{2}-[01]?\d-[0-3]?\d|[0-3]?\d[/-][0-3]?\d[/-](?:19|20)\d{2}|(?:[\p{L}.]{3,12}\s+[0-3]?\d|[0-3]?\d\s+[\p{L}.]{3,12})\s*,?\s*(?:19|20)\d{2})\b/iu;

export function hasExplicitCvDateToken(text: string): boolean {
  return EXPLICIT_DATE_TOKEN_PATTERN.test(text);
}

export function extractCvDateMentions(text: string, referenceDate: Date): CvDateMention[] {
  const mentions: CvDateMention[] = [];
  const seen = new Set<string>();
  const occupiedRanges: Array<[number, number]> = [];
  const overlapsSpecificDate = (start: number, end: number) =>
    occupiedRanges.some(([occupiedStart, occupiedEnd]) => start < occupiedEnd && end > occupiedStart);
  const occupy = (match: RegExpMatchArray) => {
    const start = match.index ?? 0;
    occupiedRanges.push([start, start + match[0].length]);
  };

  for (const match of text.matchAll(/\b((?:19|20)\d{2})-([01]?\d)-([0-3]?\d)\b/gu)) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    occupy(match);
    if (!isValidDate(year, month, day)) continue;
    addMention(mentions, seen, match[0], year, referenceDate, month, day);
  }

  for (const match of text.matchAll(/\b([0-3]?\d)[/-]([01]?\d)[/-]((?:19|20)\d{2})\b/gu)) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    occupy(match);

    const isDayFirst = first > 12 && second <= 12;
    const isMonthFirst = second > 12 && first <= 12;
    if (!isDayFirst && !isMonthFirst) continue;

    const day = isDayFirst ? first : second;
    const month = isDayFirst ? second : first;
    if (!isValidDate(year, month, day)) continue;
    addMention(mentions, seen, match[0], year, referenceDate, month, day);
  }

  for (const match of text.matchAll(/([\p{L}.]{3,12})\s+([0-3]?\d)\s*,?\s*((?:19|20)\d{2})/gu)) {
    const month = MONTHS[normalizeMonth(match[1])];
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (!month || !isValidDate(year, month, day)) continue;
    addMention(mentions, seen, match[0], year, referenceDate, month, day);
    occupy(match);
  }

  for (const match of text.matchAll(/\b([0-3]?\d)\s+([\p{L}.]{3,12})\s*,?\s*((?:19|20)\d{2})/gu)) {
    const month = MONTHS[normalizeMonth(match[2])];
    const day = Number(match[1]);
    const year = Number(match[3]);
    if (!month || !isValidDate(year, month, day)) continue;
    addMention(mentions, seen, match[0], year, referenceDate, month, day);
    occupy(match);
  }

  for (const match of text.matchAll(/\b(0?[1-9]|1[0-2])[/-]((?:19|20)\d{2})\b/gu)) {
    const start = match.index ?? 0;
    if (overlapsSpecificDate(start, start + match[0].length)) continue;
    addMention(mentions, seen, match[0], Number(match[2]), referenceDate, Number(match[1]));
    occupy(match);
  }

  for (const match of text.matchAll(/\b([\p{L}.]{3,12})\s*,?\s*((?:19|20)\d{2})\b/gu)) {
    const start = match.index ?? 0;
    if (overlapsSpecificDate(start, start + match[0].length)) continue;
    const month = MONTHS[normalizeMonth(match[1])];
    if (!month) continue;
    addMention(mentions, seen, match[0], Number(match[2]), referenceDate, month);
    occupy(match);
  }

  for (const match of text.matchAll(/\b((?:19|20)\d{2})\b/gu)) {
    const start = match.index ?? 0;
    if (overlapsSpecificDate(start, start + match[0].length)) continue;
    addMention(mentions, seen, match[0], Number(match[1]), referenceDate);
  }

  return mentions;
}

export function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildVerifiedDateFacts(cvText: string, referenceDate: Date): string {
  const facts = extractCvDateMentions(cvText, referenceDate);
  if (facts.length === 0) return '- No se detectaron fechas estructuradas en el texto del CV.';
  return facts.map((fact) => `- "${fact.raw}" => ${fact.relation.toUpperCase()}`).join('\n');
}
