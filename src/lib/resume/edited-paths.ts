/**
 * Dot paths into a resume document that the user typed themselves, e.g.
 * `summary`, `header.email`, `experiences.2.bullets.0`, `skills`.
 *
 * The set lives on the document (`userEditedPaths`) so that
 * text counts as the user's own rather than AI-verified. The helpers here
 * keep the set coherent when list items move: reordering or deleting an item
 * must move its marks with it, not leave them pointing at a neighbour.
 */

export function markEdited(paths: readonly string[], path: string): string[] {
  if (paths.includes(path)) return [...paths];
  return [...paths, path];
}

/**
 * Re-index marks under a list after its items were rearranged. `mapping` maps an
 * old index to its new index, or `null` when the item was removed.
 */
function remapListPaths(
  paths: readonly string[],
  listPath: string,
  mapping: (oldIndex: number) => number | null,
): string[] {
  const prefix = `${listPath}.`;
  const out: string[] = [];
  for (const path of paths) {
    if (!path.startsWith(prefix)) {
      out.push(path);
      continue;
    }
    const rest = path.slice(prefix.length);
    const [indexPart, ...tail] = rest.split('.');
    const oldIndex = Number(indexPart);
    if (!Number.isInteger(oldIndex)) {
      out.push(path);
      continue;
    }
    const newIndex = mapping(oldIndex);
    if (newIndex === null) continue;
    out.push([listPath, String(newIndex), ...tail].join('.'));
  }
  return [...new Set(out)];
}

/** Marks after swapping items `a` and `b` of the list at `listPath`. */
export function swapListPaths(paths: readonly string[], listPath: string, a: number, b: number): string[] {
  return remapListPaths(paths, listPath, (i) => (i === a ? b : i === b ? a : i));
}

/** Marks after removing item `index` of the list at `listPath`. */
export function removeListPaths(paths: readonly string[], listPath: string, index: number): string[] {
  return remapListPaths(paths, listPath, (i) => (i === index ? null : i > index ? i - 1 : i));
}

/**
 * Dot paths of every non-empty text under `value` (`experiences.0.bullets.1`),
 * for marking a whole body the person typed without the catch-all `document`
 * mark, which no accepted assist could ever clear.
 */
export function filledLeafPaths(value: unknown, prefix = ''): string[] {
  const join = (key: string | number) => (prefix ? `${prefix}.${key}` : String(key));
  if (typeof value === 'string') return value.trim() && prefix ? [prefix] : [];
  if (Array.isArray(value)) return value.flatMap((item, i) => filledLeafPaths(item, join(i)));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => filledLeafPaths(item, join(key)));
  }
  return [];
}
