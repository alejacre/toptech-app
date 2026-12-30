// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildWithdrawalAckEmail, buildWithdrawalAdminNotice } from '../../../convex/lib/withdrawalAckEmail';

// 3 Nov 2026 10:15 Madrid.
const REQUESTED_AT = Date.UTC(2026, 10, 3, 9, 15, 0);
const APP_URL = 'https://www.toptech.es/';

function ack(
  locale: 'es' | 'en' | 'fr' | 'it',
  overrides: Partial<Parameters<typeof buildWithdrawalAckEmail>[0]> = {},
) {
  return buildWithdrawalAckEmail({
    locale,
    planCode: 'elite_3m_500',
    requestedAt: REQUESTED_AT,
    appUrl: APP_URL,
    ...overrides,
  });
}

/** The acknowledgement on a durable medium (EU Directive 2011/83 art. 11a, TRLGDCU art. 106). */
describe('buildWithdrawalAckEmail', () => {
  it('confirms the plan, the date and time of the request and the next steps in Spanish', () => {
    const email = ack('es', { name: 'Ana' });
    expect(email.subject).toBe('Hemos recibido tu desistimiento: Plan Elite');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('Plan Elite');
      expect(body).toContain('3 de noviembre de 2026');
      expect(body).toContain('10:15');
      expect(body).toMatch(/14 días/);
      // No plan on sale includes sessions: everything back, whatever the plan.
      expect(body).toContain('Te devolvemos todo lo que pagaste.');
      expect(body).not.toMatch(/sesión|120/);
      expect(body).not.toMatch(/proporcional/);
      expect(body).toContain('admin@toptech.es');
    }
    expect(email.text).toContain('Ana');
  });

  it.each(['en', 'fr', 'it'] as const)('is written in %s', (locale) => {
    const email = ack(locale);
    expect(email.subject).not.toMatch(/desistimiento/);
    expect(email.text).toContain('14');
    expect(email.html).toContain(`lang="${locale}"`);
  });

  it('names the Follow-up plan and says it will not renew', () => {
    const email = ack('es', { planCode: 'followup_monthly_1999' });
    expect(email.text).toContain('Plan Follow-up');
    expect(email.text).toMatch(/no se renovará/);
    expect(email.text).toContain('Te devolvemos todo lo que pagaste.');
    expect(email.text).not.toMatch(/sesión/);
  });

  it('keeps the old rule for an older purchase with sessions already held', () => {
    const email = ack('es', { planCode: 'pro_3m_150', sessionsHeld: 1 });
    expect(email.text).toContain(
      'Como ya hiciste sesiones de las que incluía tu plan, te devolvemos el importe menos 120\u00a0€ por cada sesión realizada.',
    );
    expect(email.text).not.toContain('Te devolvemos todo lo que pagaste.');
    for (const locale of ['en', 'fr', 'it'] as const) {
      expect(ack(locale, { sessionsHeld: 2 }).text).toMatch(/120/);
      expect(ack(locale, { sessionsHeld: 0 }).text).not.toMatch(/120/);
    }
  });

  it('escapes the account name in the HTML', () => {
    const email = ack('es', { name: '<b>Ana</b>' });
    expect(email.html).not.toContain('<b>Ana</b>');
    expect(email.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
  });
});

describe('buildWithdrawalAdminNotice', () => {
  it('tells the admin who withdrew, from which plan and the refund deadline', () => {
    const notice = buildWithdrawalAdminNotice({
      planCode: 'pro_3m_150',
      userEmail: 'ana@example.com',
      userName: 'Ana',
      requestedAt: REQUESTED_AT,
      appUrl: APP_URL,
    });
    expect(notice.subject).toBe('Desistimiento recibido: Plan Pro');
    expect(notice.text).toContain('ana@example.com');
    expect(notice.text).toContain('17 de noviembre de 2026');
    expect(notice.text).toContain('https://www.toptech.es/admin/users');
    expect(notice.text).toContain(
      'La app sugiere el importe: todo lo pagado (menos 120\u00a0€ por sesión hecha, solo en compras antiguas con coaching).',
    );
    expect(notice.text).not.toMatch(/proporcional/);
  });
});
