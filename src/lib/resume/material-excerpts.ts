import { foldText } from '@/lib/utils/fold-text';

/**
 * The few paragraphs of the person's material ("Mi material") that matter for
 * one assist, so the prompt carries evidence, not the whole archive. Scored by
 * shared meaningful words with the text being improved and its role; plain and
 * deterministic, the model never chooses what it may cite.
 */

export interface MaterialText {
  title: string;
  text: string;
}

const MIN_WORD = 4;

function words(text: string): Set<string> {
  return new Set(
    foldText(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= MIN_WORD || /\d/.test(word)),
  );
}

export function selectMaterialExcerpts(materials: MaterialText[], query: string, budget: number): MaterialText[] {
  const wanted = words(query);
  if (wanted.size === 0 || budget <= 0) return [];
  const scored = materials.flatMap((material, docIndex) =>
    material.text
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .map((paragraph, order) => {
        let score = 0;
        for (const word of words(paragraph)) if (wanted.has(word)) score += /\d/.test(word) ? 2 : 1;
        return { title: material.title, text: paragraph, score, docIndex, order };
      }),
  );
  const picked: Array<(typeof scored)[number]> = [];
  let used = 0;
  for (const item of scored.filter((p) => p.score > 0).sort((a, b) => b.score - a.score)) {
    const truncated = item.text.length > budget - used;
    const text = truncated ? item.text.slice(0, Math.max(0, budget - used)) : item.text;
    // Only a cut-off remainder too short to mean anything ends the selection.
    if (truncated && (text.length < 20 || !text)) break;
    picked.push({ ...item, text });
    used += text.length;
    if (used >= budget) break;
  }
  // Group by document and keep each document's own order, so excerpts read naturally.
  return picked
    .sort((a, b) => a.docIndex - b.docIndex || a.order - b.order)
    .reduce<MaterialText[]>((out, item) => {
      const last = out[out.length - 1];
      if (last && last.title === item.title) last.text = `${last.text}\n\n${item.text}`;
      else out.push({ title: item.title, text: item.text });
      return out;
    }, [])
    .sort((a, b) => scoreOf(b, wanted) - scoreOf(a, wanted));
}

function scoreOf(excerpt: MaterialText, wanted: Set<string>): number {
  let score = 0;
  for (const word of words(excerpt.text)) if (wanted.has(word)) score += 1;
  return score;
}
