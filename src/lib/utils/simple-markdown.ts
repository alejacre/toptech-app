import { ReactNode, createElement } from 'react';

/**
 * Simple markdown parser - supports **bold** and line breaks
 * Returns array of React nodes for safe rendering
 */
export function parseSimpleMarkdown(text: string): ReactNode[] {
  // Handle both real newlines and escaped \n sequences from AI responses
  const normalizedText = text.replace(/\\n/g, '\n');
  const lines = normalizedText.split('\n');

  return lines.flatMap((line, lineIndex) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    const lineNodes: ReactNode[] = parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return createElement('strong', { key: `${lineIndex}-${i}` }, part.slice(2, -2));
      }
      return part;
    });

    // Add <br/> between lines (not after the last one)
    if (lineIndex < lines.length - 1) {
      lineNodes.push(createElement('br', { key: `br-${lineIndex}` }));
    }
    return lineNodes;
  });
}
