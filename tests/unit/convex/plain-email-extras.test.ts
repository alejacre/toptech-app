// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extraLineApplies,
  renderPlainEmail,
  validatePlainContent,
  type PlainContent,
} from '../../../convex/lib/plainEmail';

const HOME = 'https://www.toptech.es';
const UNSUBSCRIBE = 'https://www.toptech.es/unsubscribe?token=tok-1';
const VIDEO = 'https://youtu.be/81_wRxNHZEs?utm_source=email&utm_medium=newsletter&utm_campaign=bf26&utm_content=v2_d';

/** V2 as Laura wrote it (files/business/email-bf-2026/emails.md), shortened. */
const V2: PlainContent = {
  subject: '«Me llaman, hago la entrevista y luego nada»',
  preheader: 'Lo que buscaba cuando entrevistaba en Amazon.',
  body:
    'Hola, {nombre}:\n\n¿Te suena alguna de estas?\n\n' +
    `→ Ver el vídeo (2 min): [youtu.be/81_wRxNHZEs](${VIDEO})\n\nLaura`,
  extraLine: {
    text: 'Este es el bloqueo que te salió en el diagnóstico. Empieza por aquí.',
    segments: ['D'],
    secondBrakes: ['english'],
  },
  image: {
    src: 'https://www.toptech.es/email/bf26/v2-d.png',
    href: VIDEO,
    alt: 'Vídeo de Laura: Se cae al final (2 min)',
  },
};

const render = (content: PlainContent, showExtraLine: boolean, firstName = 'Ana') =>
  renderPlainEmail(content, { firstName, unsubscribeUrl: UNSUBSCRIBE, showExtraLine }, HOME);

describe('per-profile extra line', () => {
  it('applies to a listed segment or a listed second brake, never to anyone else', () => {
    const line = V2.extraLine!;
    expect(extraLineApplies(line, { segment: 'D' })).toBe(true);
    expect(extraLineApplies(line, { segment: 'A', secondBrake: 'english' })).toBe(true);
    expect(extraLineApplies(line, { segment: 'A', secondBrake: 'money' })).toBe(false);
    expect(extraLineApplies(line, {})).toBe(false);
    expect(extraLineApplies({ text: 'x', segments: ['A'] }, { secondBrake: 'english' })).toBe(false);
  });

  it('renders as its own paragraph right after the greeting, only when shown', () => {
    const shown = render(V2, true);
    const hidden = render(V2, false);
    expect(shown.text.startsWith(`Hola, Ana:\n\n${V2.extraLine!.text}\n\n¿Te suena`)).toBe(true);
    expect(hidden.text.startsWith('Hola, Ana:\n\n¿Te suena')).toBe(true);
    expect(hidden.text).not.toContain('bloqueo que te salió');
    expect(hidden.html).not.toContain('bloqueo que te salió');
    const paragraphs = [...shown.html.matchAll(/<p style="[^"]*">([\s\S]*?)<\/p>/g)].map((m) => m[1]);
    expect(paragraphs[0]).toBe('Hola, Ana:');
    expect(paragraphs[1]).toBe('Este es el bloqueo que te salió en el diagnóstico. Empieza por aquí.');
  });

  it('is escaped and personalised like the body', () => {
    const content: PlainContent = { ...V2, extraLine: { text: '{nombre}, <b>esto</b> es para ti.', segments: ['D'] } };
    expect(render(content, true).html).toContain('Ana, &lt;b&gt;esto&lt;/b&gt; es para ti.');
    expect(render(content, true, '').text).toContain('Hola:\n\n<b>esto</b> es para ti.');
  });

  it('refuses an empty line, a line with a link or a blank line, and one nobody gets', () => {
    const bad = (extraLine: PlainContent['extraLine']) => () => validatePlainContent({ ...V2, extraLine });
    expect(bad({ text: '  ', segments: ['D'] })).toThrow(/línea extra/i);
    expect(bad({ text: 'Mira [esto](https://www.toptech.es)', segments: ['D'] })).toThrow(/línea extra/i);
    expect(bad({ text: 'Mira https://www.toptech.es', segments: ['D'] })).toThrow(/línea extra/i);
    expect(bad({ text: 'Uno\n\nDos', segments: ['D'] })).toThrow(/línea extra/i);
    expect(bad({ text: 'Para nadie', segments: [] })).toThrow(/perfil/i);
    expect(bad({ text: 'Para nadie', segments: [], secondBrakes: [] })).toThrow(/perfil/i);
    expect(bad({ text: 'x'.repeat(301), segments: ['D'] })).toThrow(/línea extra/i);
    expect(() => validatePlainContent(V2)).not.toThrow();
  });
});

describe('linked thumbnail', () => {
  it('HTML: the image linked to its href, width 520 (the 560 px column minus padding) and alt text, right before the paragraph with that link', () => {
    const { html } = render(V2, false);
    const image =
      `<a href="${VIDEO.replace(/&/g, '&amp;')}" style="text-decoration: none;">` +
      '<img src="https://www.toptech.es/email/bf26/v2-d.png" alt="Vídeo de Laura: Se cae al final (2 min)" width="520" style="display: block; width: 100%; max-width: 520px; height: auto; border: 0;"';
    expect(html).toContain(image);
    expect(html.indexOf('<img')).toBeLessThan(html.indexOf('→ Ver el vídeo'));
    expect(html.indexOf('<img')).toBeGreaterThan(html.indexOf('¿Te suena'));
    expect(html.match(/<img /g)).toHaveLength(1);
    // A requested width sets both the attribute and the CSS cap; never forced wider.
    const narrow = render({ ...V2, image: { ...V2.image!, width: 480 } }, false).html;
    expect(narrow).toContain('width="480"');
    expect(narrow).toContain('max-width: 480px;');
    expect(narrow).not.toContain('600');
  });

  it('text part: the alt and the href in the same place', () => {
    const { text } = render(V2, false);
    expect(text).toContain(`¿Te suena alguna de estas?\n\nVídeo de Laura: Se cae al final (2 min) (${VIDEO})\n\n→ Ver`);
  });

  it('refuses an image outside www.toptech.es, a non-https href, a missing alt, or an href the body does not link', () => {
    const bad = (image: Partial<NonNullable<PlainContent['image']>>) => () =>
      validatePlainContent({ ...V2, image: { ...V2.image!, ...image } });
    expect(bad({ src: 'https://evil.example/x.png' })).toThrow(/imagen/i);
    expect(bad({ src: 'http://www.toptech.es/email/bf26/v2-d.png' })).toThrow(/imagen/i);
    expect(bad({ src: 'https://www.toptech.es.evil.example/x.png' })).toThrow(/imagen/i);
    expect(bad({ src: 'https://www.toptech.es/email/x.png" onerror="x' })).toThrow(/imagen/i);
    expect(bad({ href: 'http://youtu.be/81_wRxNHZEs' })).toThrow(/imagen/i);
    expect(bad({ href: 'javascript:alert(1)' })).toThrow(/imagen/i);
    expect(bad({ alt: ' ' })).toThrow(/alternativo/i);
    expect(bad({ alt: 'a\nb' })).toThrow(/alternativo/i);
    expect(bad({ width: 900 })).toThrow(/ancho/i);
    // Wider than the 520 px column would overflow it in clients that honour the attribute.
    expect(bad({ width: 600 })).toThrow(/ancho/i);
    // Alt text is never personalised: a placeholder would reach the inbox literally.
    expect(bad({ alt: 'Vídeo para {nombre}' })).toThrow(/alternativo/i);
    expect(bad({ alt: 'Vídeo {x}' })).toThrow(/alternativo/i);
    expect(bad({ width: 10.5 })).toThrow(/ancho/i);
    // One link per email: the thumbnail points where the body's link points.
    expect(bad({ href: 'https://youtu.be/otro' })).toThrow(/enlace del cuerpo/i);
  });
});

describe('editions without the new fields', () => {
  it('render byte for byte as before (retries of E01-E04 keep their idempotent bytes)', () => {
    const E01: PlainContent = {
      subject: '{nombre}, ¿qué te frena?',
      preheader: 'Cuatro minutos, {nombre}',
      body:
        'Hola, {nombre}:\n\nHe preparado un diagnóstico.\nSon cuatro minutos.\n\n' +
        '[Haz el diagnóstico](/diagnostico?utm_source=newsletter&utm_campaign=bf2026&utm_content=e01a)\n\n' +
        'Más en https://www.toptech.es/recursos.\n\nLaura',
    };
    const hash = (firstName: string, showExtraLine?: boolean) =>
      createHash('sha256')
        .update(JSON.stringify(renderPlainEmail(E01, { firstName, unsubscribeUrl: UNSUBSCRIBE, showExtraLine }, HOME)))
        .digest('hex');
    // Hashes of the render before extra lines and images existed.
    expect(hash('Ana')).toBe('bfdef6ffef9d65ac6f150618718038c0589dff43690b1aa84557d22df528a39f');
    expect(hash('')).toBe('f65c44e08f29b5a0d51b0ec83bcc0da76202735f286dc46e2acf3c37aff28b67');
    expect(hash('Ana', true)).toBe('bfdef6ffef9d65ac6f150618718038c0589dff43690b1aa84557d22df528a39f');
  });
});

describe('extra line and thumbnail together', () => {
  it('the line still follows the greeting when the greeting paragraph holds the link', () => {
    const content: PlainContent = { ...V2, body: `Hola, {nombre}: [mira el vídeo](${VIDEO})\n\nLaura` };
    const { text } = render(content, true);
    expect(text.startsWith(`Vídeo de Laura: Se cae al final (2 min) (${VIDEO})\n\nHola, Ana:`)).toBe(true);
    // Thumbnail before the greeting (it holds the link), the line right after the greeting.
    expect(text).toContain(`(${VIDEO})\n\n${V2.extraLine!.text}\n\nLaura`);
  });
});

describe('links on a phone', () => {
  const E01_LINK =
    'https://www.toptech.es/diagnostico?utm_source=email&utm_medium=newsletter&utm_campaign=bf26&utm_content=e01';
  const V1_LINK =
    'https://youtu.be/dn0GBXYdUdw?utm_source=email&utm_medium=newsletter&utm_campaign=bf26&utm_content=v1_a';
  const withBody = (body: string): PlainContent => ({ subject: 's', body });

  it('refuses a bare URL longer than 40 characters: it would not wrap on a phone', () => {
    for (const url of [E01_LINK, V1_LINK]) {
      expect(() => validatePlainContent(withBody(`Hola:\n\nHaz el diagnóstico: ${url}\n\nLaura`))).toThrow(
        'Escribe los enlaces largos como [texto](url): una URL larga no cabe en el móvil',
      );
    }
  });

  it('accepts the same links labelled, and a short bare URL', () => {
    expect(() => validatePlainContent(withBody(`Hola:\n\n[Haz el diagnóstico](${E01_LINK})`))).not.toThrow();
    expect(() =>
      validatePlainContent(withBody(`Hola:\n\n→ Ver el vídeo (2 min): [youtu.be/dn0GBXYdUdw](${V1_LINK})`)),
    ).not.toThrow();
    expect(() => validatePlainContent(withBody('Hola:\n\nEntra en https://www.toptech.es/diagnostico.'))).not.toThrow();
  });

  it('never runs at send: an edition stored before the rule still renders', () => {
    const stored = withBody(`Hola:\n\n${E01_LINK}`);
    expect(renderPlainEmail(stored, { firstName: '', unsubscribeUrl: UNSUBSCRIBE }, HOME).text).toContain(E01_LINK);
  });
});

describe('link labels', () => {
  const URL = 'https://www.toptech.es/diagnostico?utm_source=email&utm_content=e01';
  const withBody = (body: string): PlainContent => ({ subject: 's', body });

  it('refuses a label that looks like a URL other than its link (it reads as phishing)', () => {
    for (const label of ['https://www.toptech.es/diagnostico', 'www.toptech.es', 'WWW.toptech.es/pro', 'ftp://x']) {
      expect(() => validatePlainContent(withBody(`Hola:\n\n[${label}](${URL})`))).toThrow(/parece una URL/);
    }
  });

  it('accepts ordinary labels, a short domain-like label without scheme or www, and a bare URL', () => {
    expect(() => validatePlainContent(withBody(`Hola:\n\n[Haz el diagnóstico](${URL})`))).not.toThrow();
    expect(() =>
      validatePlainContent(
        withBody('Hola:\n\n→ Ver el vídeo: [youtu.be/dn0GBXYdUdw](https://youtu.be/dn0GBXYdUdw?utm_content=v1_a)'),
      ),
    ).not.toThrow();
    expect(() => validatePlainContent(withBody('Hola:\n\nEntra en https://www.toptech.es/pro.'))).not.toThrow();
  });
});
