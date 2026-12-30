// No imports: Convex bundles this module and resolves no `@/` aliases.

/** The text without combining accents (`Gestión` → `Gestion`); case and everything else kept. */
export function stripAccents(text: string): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

/** The text as matching compares it: accents dropped and lower-cased, so `Gestión` and `gestion` are equal. */
export function foldText(text: string): string {
  return stripAccents(text).toLowerCase();
}
