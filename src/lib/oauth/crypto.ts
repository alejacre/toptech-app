import { webcrypto } from 'crypto';
import { secretMatches } from '@/lib/server/secret-compare';

const enc = new TextEncoder();

/** Base64url-encode bytes (no padding), per RFC 7636 / RFC 4648 §5. */
function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of a UTF-8 string, base64url-encoded. Used for at-rest token/code hashes and PKCE S256. */
export async function sha256Base64url(input: string): Promise<string> {
  const digest = await webcrypto.subtle.digest('SHA-256', enc.encode(input));
  return base64url(new Uint8Array(digest));
}

/** Cryptographically-random URL-safe token (default 32 bytes ≈ 43 base64url chars). */
export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  webcrypto.getRandomValues(buf);
  return base64url(buf);
}

/** Random opaque identifier (UUID) for clients and auth requests. */
export function randomId(): string {
  return webcrypto.randomUUID();
}

/**
 * Verify a PKCE code_verifier against a stored code_challenge.
 * Only S256 is supported (plain is disallowed by OAuth 2.1 for our clients).
 */
export async function verifyPkceS256(codeVerifier: string, codeChallenge: string): Promise<boolean> {
  if (!codeVerifier || !codeChallenge) return false;
  return secretMatches(await sha256Base64url(codeVerifier), codeChallenge);
}
