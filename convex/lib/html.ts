/** Escape text for interpolation into HTML emails (single quote included). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ESCAPED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/**
 * Undo one `escapeHtml`, in a single pass, so text typed as '&lt;' (stored
 * '&amp;lt;') comes back as '&lt;', not '<'. For plain-text contexts built
 * from content stored escaped, such as an email subject.
 */
export function unescapeHtml(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ESCAPED_ENTITIES[entity]);
}
