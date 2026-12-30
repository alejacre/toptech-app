// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canSendCareerDiagnosticEmail, renderCareerDiagnosticEmail } from '../../../convex/lib/careerDiagnostic';

describe('canSendCareerDiagnosticEmail', () => {
  it('sends nothing unless CAREER_DIAGNOSTIC_EMAILS_ENABLED is exactly true', () => {
    expect(canSendCareerDiagnosticEmail('ana@example.com', {})).toBe(false);
    expect(canSendCareerDiagnosticEmail('ana@example.com', { CAREER_DIAGNOSTIC_EMAILS_ENABLED: 'yes' })).toBe(false);
    expect(canSendCareerDiagnosticEmail('ana@example.com', { CAREER_DIAGNOSTIC_EMAILS_ENABLED: 'true' })).toBe(true);
  });

  it('limits recipients to the allowlist when one is set', () => {
    const env = {
      CAREER_DIAGNOSTIC_EMAILS_ENABLED: 'true',
      CAREER_DIAGNOSTIC_EMAILS_ALLOWLIST: ' QA@example.com ,x@y.z',
    };
    expect(canSendCareerDiagnosticEmail('qa@example.com', env)).toBe(true);
    expect(canSendCareerDiagnosticEmail('ana@example.com', env)).toBe(false);
  });
});

describe('renderCareerDiagnosticEmail', () => {
  const email = renderCareerDiagnosticEmail({
    locale: 'en',
    segment: 'C',
    answers: [{ questionId: 'experience', optionId: 'y6to9' }],
    origin: { utm_source: 'linkedin', utm_campaign: 'diag' },
    appUrl: 'https://www.toptech.es',
  });

  it('carries the root cause, the three actions, without echoing visitor-typed text', () => {
    expect(email.subject).toBe('Tu diagnóstico de carrera: Sin dirección');
    expect(email.text).toContain('«Quiero cambiar, pero no sé a qué»');
    expect(email.html).toContain('«Quiero cambiar, pero no sé a qué»');
    expect(email.text).toContain('tu problema no es encontrar trabajo, es saber cuál buscar.');
    expect(email.text).toContain('entre 6 y 9 años trabajando');
    expect(email.text).toContain('3. Compara en Salary Radar cuánto se paga cada rol.');
    expect(email.text).toContain('Hola:');
  });

  it('links the Pro plan in the lead locale with the campaign forwarded, and the free tool', () => {
    expect(email.html).toContain(
      'https://www.toptech.es/en/pricing?plan=pro&amp;utm_source=linkedin&amp;utm_campaign=diag',
    );
    expect(email.text).toContain('Quiero TŌPTĒCH Pro: https://www.toptech.es/en/pricing?plan=pro&utm_source=linkedin');
    // Coaching ended: the report sells the tool, never a session with Laura.
    expect(email.text).not.toMatch(/sesión|60 min|oferta\?/);
    expect(email.text).toContain('https://www.toptech.es/en/salary');
  });

  it('has no second-brake line for the short form', () => {
    expect(email.text).not.toContain('Salary Radar te dice');
  });
});

describe('renderCareerDiagnosticEmail (long form)', () => {
  const base = { locale: 'es', origin: {}, appUrl: 'https://www.toptech.es' };

  it('renders B with Resources and the second-brake line with the gap', () => {
    const email = renderCareerDiagnosticEmail({
      ...base,
      segment: 'B',
      answers: [{ questionId: 'channel', optionId: 'portals' }],
      secondBrake: 'money',
      salaryGap: 17_500,
    });
    expect(email.subject).toBe('Tu diagnóstico de carrera: Puerta equivocada');
    expect(email.text).toContain('3. Pide un café de 15 minutos, no un trabajo (plantilla en Resources).');
    expect(email.text).toContain('Tu objetivo está unos 17.500 € por encima de lo que cobras.');
    expect(email.text).toContain('https://www.toptech.es/resources');
  });

  it('renders E with the brake quoted back and the english line', () => {
    const email = renderCareerDiagnosticEmail({
      ...base,
      segment: 'E',
      answers: [
        { questionId: 'brakes', optionId: 'englishInterviews' },
        { questionId: 'brakes', optionId: 'seniority' },
      ],
      secondBrake: 'english',
    });
    expect(email.text).toContain(
      'Quieres cambiar, pero te da miedo perder la antigüedad, la indemnización o la conciliación. Es lógico: tienes algo que perder. Pero quedarte también tiene un precio.',
    );
    expect(email.text).toContain('Practica tus 6 historias en inglés con Mock Interview.');
  });
});
