import { discardsOnMap, type DiscardedRole } from './normalize';

/**
 * Discards the user chose but has not recomputed yet. They live in
 * sessionStorage per map, so a reload keeps them and another map never
 * inherits them; a successful recompute clears them.
 */
const keyFor = (selfMapId: string) => `toptech:self-mapping:pending:${selfMapId}`;

function isDiscard(value: unknown): value is DiscardedRole {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as DiscardedRole).title === 'string' &&
    typeof (value as DiscardedRole).reason === 'string'
  );
}

/** The pending discards saved for this map that still name one of its roles. */
export function readPendingDiscards(selfMapId: string, roles: { title: string }[]): DiscardedRole[] {
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(keyFor(selfMapId)) ?? '[]');
    return Array.isArray(raw) ? discardsOnMap(roles, raw.filter(isDiscard)) : [];
  } catch {
    return [];
  }
}

export function writePendingDiscards(selfMapId: string, discards: DiscardedRole[]): void {
  try {
    if (discards.length === 0) window.sessionStorage.removeItem(keyFor(selfMapId));
    else window.sessionStorage.setItem(keyFor(selfMapId), JSON.stringify(discards));
  } catch {
    // Private mode or a full quota: the discards still work for this visit.
  }
}
