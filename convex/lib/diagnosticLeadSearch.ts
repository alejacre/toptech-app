import type { Segment } from '../../src/lib/career-diagnostic/engine';

/**
 * The names the admin sees for each segment, form kind and source kind, in
 * every admin language (es, en, fr, it; `messages/*.json` →
 * `admin.diagnosticLeads`), so the server-side lead search matches whatever
 * language the admin types in. A test keeps it in step with the copy.
 */
export const DIAGNOSTIC_SEARCH_NAMES = {
  segments: {
    A: ['Invisible', 'Invisibile'],
    B: ['Puerta equivocada', 'Wrong door', 'Mauvaise porte', 'Porta sbagliata'],
    C: ['Sin dirección', 'No direction', 'Sans direction', 'Senza direzione'],
    D: ['Se cae al final', 'Falls at the end', 'Bloque à la fin', 'Cade alla fine'],
    E: ['Cómodo pero estancado', 'Comfortable but stuck', 'À l’aise mais bloqué', 'Comodo ma bloccato'],
    M: ['Dinero sobre la mesa', 'Money on the table', 'Argent sur la table', 'Soldi sul tavolo'],
  } satisfies Record<Segment, string[]>,
  forms: {
    short: ['Corto', 'Short', 'Court', 'Breve'],
    long: ['Largo', 'Long', 'Lungo'],
  },
  /** A lead with no `utm_source`. */
  direct: ['Direct', 'Directo', 'Diretto'],
  /** A lead from a referring site: the words before the host (`funnel.referral`). */
  referral: ['Web de origen', 'Referring site', "Site d'origine", 'Sito di provenienza'],
} as const;
