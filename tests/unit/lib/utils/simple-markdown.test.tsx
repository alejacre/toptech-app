import { describe, it, expect } from 'vitest';
import { isValidElement } from 'react';
import { parseSimpleMarkdown } from '@/lib/utils/simple-markdown';

describe('parseSimpleMarkdown', () => {
  it('returns plain text untouched', () => {
    expect(parseSimpleMarkdown('hola mundo')).toEqual(['hola mundo']);
  });

  it('converts **bold** spans to <strong> elements', () => {
    const nodes = parseSimpleMarkdown('esto es **importante** aqui');
    const strong = nodes.find((n) => isValidElement(n));
    expect(strong).toBeDefined();
    expect((strong as React.ReactElement<{ children: string }>).props.children).toBe('importante');
  });

  it('inserts <br/> between lines but not after the last one', () => {
    const nodes = parseSimpleMarkdown('linea 1\nlinea 2');
    const brs = nodes.filter((n) => isValidElement(n) && n.type === 'br');
    expect(brs).toHaveLength(1);
  });

  it('normalizes escaped \\n sequences from AI responses into line breaks', () => {
    const nodes = parseSimpleMarkdown('linea 1\\nlinea 2');
    const brs = nodes.filter((n) => isValidElement(n) && n.type === 'br');
    expect(brs).toHaveLength(1);
  });
});
