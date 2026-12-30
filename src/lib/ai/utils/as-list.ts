/**
 * A list from model output. The model sometimes sends a list as JSON text
 * (now and then with a trailing `;`): that is parsed; anything else that is
 * not an array is an empty list.
 */
export function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value.replace(/;\s*$/, ''));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
