// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAIN_SENDER,
  firstNameOf,
  personalize,
  renderPlainEmail,
  validatePlainContent,
  type PlainContent,
} from '../../../convex/lib/plainEmail';

const HOME = 'https://www.toptech.es';
const UNSUBSCRIBE = 'https://www.toptech.es/unsubscribe?token=tok-1';

const E01: PlainContent = {
  subject: '{nombre}, ¿qué te frena?',
  preheader: 'Cuatro minutos, {nombre}',
  body:
    'Hola, {nombre}:\n\nHe preparado un diagnóstico.\nSon cuatro minutos.\n\n' +
    '[Haz el diagnóstico](/diagnostico?utm_source=newsletter&utm_campaign=bf2026&utm_content=e01a)\n\n' +
    'Más en https://www.toptech.es/recursos.\n\nLaura',
};

describe('plain campaign email', () => {
  it('greets by first name and falls back to "Hola:" without one', () => {
    expect(personalize('Hola, {nombre}:', 'Ana')).toBe('Hola, Ana:');
    expect(personalize('Hola, {nombre}:', '')).toBe('Hola:');
    expect(personalize('Hola {nombre}:', '')).toBe('Hola:');
    expect(personalize('{nombre}, mira esto', '')).toBe('mira esto');
  });

  it('takes a safe first name from a stored full name', () => {
    expect(firstNameOf('ana maría pérez')).toBe('Ana');
    expect(firstNameOf('  José Luis ')).toBe('José');
    expect(firstNameOf("O'Neill")).toBe("O'Neill");
    // Typed on a public form: anything that is not a name is dropped, never rendered.
    expect(firstNameOf('<script>alert(1)</script>')).toBe('');
    expect(firstNameOf('[x](https://evil.example)')).toBe('');
    expect(firstNameOf(undefined)).toBe('');
  });

  it('renders a personal-looking email with text part, sender, Reply-To and a visible unsubscribe link', () => {
    const email = renderPlainEmail(E01, { firstName: 'Ana', unsubscribeUrl: UNSUBSCRIBE }, HOME);

    expect(email.from).toBe('Laura · TŌPTĒCH <laura@toptech.es>');
    expect(email.replyTo).toBe('laura@toptech.es');
    expect(email.subject).toBe('Ana, ¿qué te frena?');
    expect(email.html).toContain('<p style="margin: 0 0 16px 0; font-size: 16px; line-height: 1.6;">Hola, Ana:</p>');
    expect(email.html).toContain('He preparado un diagnóstico.<br>Son cuatro minutos.');
    // App path gets the origin; the UTM query string survives, only HTML-escaped.
    expect(email.html).toContain(
      'href="https://www.toptech.es/diagnostico?utm_source=newsletter&amp;utm_campaign=bf2026&amp;utm_content=e01a"',
    );
    // A bare URL is linked without its sentence-ending dot.
    expect(email.html).toContain('href="https://www.toptech.es/recursos"');
    expect(email.html).toContain(`href="${UNSUBSCRIBE}"`);
    expect(email.html).toContain('Darme de baja');
    expect(email.html).toContain('Cuatro minutos, Ana');
    // No template chrome.
    expect(email.html).not.toContain('Career Drop');
    expect(email.html).not.toMatch(/<img|<table/);

    expect(email.text).toBe(
      'Hola, Ana:\n\nHe preparado un diagnóstico.\nSon cuatro minutos.\n\n' +
        'Haz el diagnóstico (https://www.toptech.es/diagnostico?utm_source=newsletter&utm_campaign=bf2026&utm_content=e01a)\n\n' +
        'Más en https://www.toptech.es/recursos.\n\nLaura\n\n--\n' +
        'Recibes este email porque te suscribiste a la newsletter de TŌPTĒCH.\n' +
        `Darme de baja: ${UNSUBSCRIBE}\n`,
    );
  });

  it('renders the no-name fallback in subject, preheader and body', () => {
    const email = renderPlainEmail(E01, { firstName: '', unsubscribeUrl: UNSUBSCRIBE }, HOME);
    expect(email.subject).toBe('¿qué te frena?');
    expect(email.text.startsWith('Hola:\n\n')).toBe(true);
    expect(email.html).toContain('>Cuatro minutos<');
  });

  it('escapes every text and uses the edition sender when set', () => {
    const email = renderPlainEmail(
      {
        subject: 'Hola',
        body: 'Precio <b>99 €</b> & "más"',
        sender: { fromName: 'TŌPTĒCH', fromAddress: 'newsletter@toptech.es', replyTo: 'laura@toptech.es' },
      },
      { firstName: 'Ana', unsubscribeUrl: UNSUBSCRIBE },
      HOME,
    );
    expect(email.html).toContain('Precio &lt;b&gt;99 €&lt;/b&gt; &amp; &quot;más&quot;');
    expect(email.from).toBe('TŌPTĒCH <newsletter@toptech.es>');
    expect(email.replyTo).toBe('laura@toptech.es');
  });

  it('refuses unsafe content before it is stored', () => {
    const ok = { subject: 'Asunto', body: 'Cuerpo' };
    expect(() => validatePlainContent(ok)).not.toThrow();
    expect(() => validatePlainContent({ ...ok, subject: ' ' })).toThrow(/asunto/);
    expect(() => validatePlainContent({ ...ok, subject: 'a\nBcc: x@evil.example' })).toThrow(/saltos/);
    expect(() => validatePlainContent({ ...ok, body: '[mal](http://insecure.example)' })).toThrow(/Enlace/);
    expect(() => validatePlainContent({ ...ok, body: '[mal](javascript:alert(1))' })).toThrow(/Enlace/);
    expect(() => validatePlainContent({ ...ok, body: '[x](/perfil?n={nombre})' })).toThrow(/Enlace/);
    expect(() =>
      validatePlainContent({ ...ok, sender: { ...DEFAULT_PLAIN_SENDER, fromName: 'Laura <x@evil.example>' } }),
    ).toThrow(/remitente/);
    expect(() =>
      validatePlainContent({
        ...ok,
        sender: { ...DEFAULT_PLAIN_SENDER, fromAddress: 'ceo@evil.example' as 'laura@toptech.es' },
      }),
    ).toThrow(/Remitente no permitido/);
  });
});
