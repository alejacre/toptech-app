import { stripAccents } from './fold-text';

const MAX_BASE_LENGTH = 100;

/**
 * A download name without extension that every OS and `Content-Disposition`
 * accept: ASCII letters, digits, `_` and `-` only, at most 100 characters.
 * A trailing `.pdf` or `.docx` is dropped; `fallback` when nothing is left.
 */
export function safeFilenameBase(name: string, fallback: string): string {
  const safe = stripAccents(name.replace(/\.(pdf|docx)$/i, ''))
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/[-_]+$/g, '');
  return safe || fallback;
}
