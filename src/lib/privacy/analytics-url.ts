import { decodeQueryComponent, mapQueryParams, withoutEmailParams } from '@/lib/email/address-mask';

/**
 * Query parameters that carry career data (`?role=` from Self Mapping into
 * Salary Radar) or a credential (unsubscribe and newsletter tokens, the OAuth
 * code and state, Stripe's checkout session id). Names match in any case.
 */
const SENSITIVE_PARAMS = new Set([
  'role',
  'token',
  'code',
  'state',
  'session_id',
  'access_token',
  'refresh_token',
  'id_token',
]);

/** `param` (`name=value`) with the sensitive parameters of a nested URL value removed; null to drop it whole. */
function withoutSensitiveParam(param: string): string | null {
  const eq = param.indexOf('=');
  const name = eq === -1 ? param : param.slice(0, eq);
  if (SENSITIVE_PARAMS.has((decodeQueryComponent(name) ?? name).toLowerCase())) return null;
  const value = eq === -1 ? null : decodeQueryComponent(param.slice(eq + 1));
  if (value === null) return param;
  // A redirect target keeps its destination and loses only its own sensitive parameters.
  const nested = withoutSensitiveQuery(value);
  return nested === value ? param : `${name}=${encodeURIComponent(nested)}`;
}

function withoutSensitiveQuery(url: string): string {
  return mapQueryParams(url, withoutSensitiveParam);
}

/**
 * `url` as analytics and error logs may keep it: without its email parameters
 * (see `withoutEmailParams`) and without the parameters in SENSITIVE_PARAMS, at
 * any depth of nested redirect URLs. Everything else keeps its encoding, so a
 * URL without them comes back unchanged.
 */
export function withoutSensitiveParams(url: string): string {
  return withoutEmailParams(withoutSensitiveQuery(url));
}
