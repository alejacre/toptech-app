import { createElement, Fragment } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installTranslationDomGuard } from '@/lib/translation-dom-guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Conditional text next to static text: React tracks each piece as its own text node.
function Status({ recording }: { recording: boolean }) {
  return createElement(
    'p',
    null,
    'Estado: ',
    recording ? 'grabando' : null,
    createElement(Fragment, null, recording ? null : 'listo'),
  );
}

// What Chrome/Edge translate does: swap each text node for a <font> wrapper.
function translate(container: HTMLElement) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const font = document.createElement('font');
    font.textContent = `[en] ${text.data}`;
    text.replaceWith(font);
  }
}

describe('translation DOM guard', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('lets React re-render a translated page instead of throwing NotFoundError', () => {
    act(() => root.render(createElement(Status, { recording: true })));
    translate(container);

    // Without the guard this is the production crash.
    expect(() => act(() => root.render(createElement(Status, { recording: false })))).toThrow(/not a child/);

    installTranslationDomGuard();
    act(() => root.render(createElement(Status, { recording: true })));
    translate(container);

    expect(() => act(() => root.render(createElement(Status, { recording: false })))).not.toThrow();
  });

  it('leaves normal DOM operations untouched', () => {
    installTranslationDomGuard();
    const parent = document.createElement('div');
    const a = parent.appendChild(document.createElement('a'));
    const b = document.createElement('b');

    parent.insertBefore(b, a);
    expect([...parent.childNodes]).toEqual([b, a]);

    parent.removeChild(a);
    expect([...parent.childNodes]).toEqual([b]);
  });
});
