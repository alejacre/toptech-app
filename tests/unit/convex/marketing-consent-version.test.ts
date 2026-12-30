// @vitest-environment node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKETING_CONSENT_VERSION } from '../../../convex/lib/marketingConsent';
import {
  MARKETING_CONSENT_VERSION as DIAGNOSTIC_MARKETING_CONSENT_VERSION,
  getDiagnosticCopy,
} from '../../../src/lib/career-diagnostic/copy';

/**
 * Every newsletter row stores the `consentVersion` its person agreed to, so a
 * changed consent sentence must ship with a new version. Each pin couples the
 * version to a hash of the exact wording in every locale: change the text,
 * bump the version, then update the pin (and the wording table in
 *.
 */
const MESSAGE_KEYS = [
  'footer.newsletter.disclaimer',
  'tools.resources.detail.newsletterOptIn',
  'auth.signup.marketingOptIn',
];
const MESSAGES_DIR = resolve(__dirname, '../../../messages');

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

function lookup(messages: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
}

function newsletterWording() {
  const wording: Record<string, unknown[]> = {};
  for (const file of readdirSync(MESSAGES_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()) {
    const messages = JSON.parse(readFileSync(join(MESSAGES_DIR, file), 'utf8'));
    wording[file] = MESSAGE_KEYS.map((key) => lookup(messages, key));
  }
  return wording;
}

describe('marketing consent version', () => {
  it('every locale has each consent sentence', () => {
    const missing = Object.entries(newsletterWording()).flatMap(([file, values]) =>
      values.flatMap((value, i) =>
        typeof value === 'string' && value.length > 0 ? [] : [`${file}: ${MESSAGE_KEYS[i]}`],
      ),
    );
    expect(missing).toEqual([]);
  });

  it('newsletter wording changes only with MARKETING_CONSENT_VERSION', () => {
    expect({ version: MARKETING_CONSENT_VERSION, wording: sha(newsletterWording()) }).toEqual({
      version: '2026-12-04',
      wording: '100f3de367747418',
    });
  });

  it('career diagnostic opt-in changes only with its own version', () => {
    expect({
      version: DIAGNOSTIC_MARKETING_CONSENT_VERSION,
      wording: sha(getDiagnosticCopy('es').capture.marketingOptIn),
    }).toEqual({
      version: 'diag-marketing-2026-10-21',
      wording: 'ca3da3d23c4bb8d7',
    });
  });
});
