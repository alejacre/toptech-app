const SNIPPET_LENGTH = 40;

/** Start of a message for an accessible name: whole words, with an ellipsis when cut. */
export function messageSnippet(message: string): string {
  const text = message.replace(/\s+/g, ' ').trim();
  if (text.length <= SNIPPET_LENGTH) return text;
  const head = text.slice(0, SNIPPET_LENGTH + 1);
  const cut = head.lastIndexOf(' ');
  return `${(cut > 0 ? head.slice(0, cut) : head.slice(0, SNIPPET_LENGTH)).trimEnd()}…`;
}
