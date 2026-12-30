/**
 * The text of a stored aiJob `userMessage`: a JSON array of content blocks (the
 * shape `toolJobParams` writes), its text blocks joined by newlines. Throws on
 * anything else: every gate that reads the prompt back would otherwise grade
 * the output against nothing and pass it silently.
 */
export function storedUserText(userMessage: string): string {
  const blocks: unknown = JSON.parse(userMessage);
  if (!Array.isArray(blocks)) throw new Error('Invalid userMessage format');
  return blocks
    .flatMap((block: { type?: unknown; text?: unknown }) =>
      block && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
    )
    .join('\n');
}

/** The body of the first `<TAG>\n…\n</TAG>` block in `text` (the fence `wrapUserContent` writes), or null. */
export function taggedBlock(text: string, tag: string): string | null {
  const open = `<${tag}>\n`;
  const start = text.indexOf(open);
  if (start === -1) return null;
  const end = text.indexOf(`\n</${tag}>`, start + open.length);
  return end === -1 ? null : text.slice(start + open.length, end);
}
