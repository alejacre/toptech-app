import { isProductionDeployment, type EmailEnv } from './email/env';

/**
 * Who receives the daily error digest on this deployment.
 *
 * Every deployment runs the same cron, so dev would otherwise mail its test
 * noise to every dev admin under the production subject. Production mails
 * ERROR_DIGEST_TO or every admin; any other deployment mails only an explicit
 * ERROR_DIGEST_TO, with a [TOPTECH DEV] subject.
 */
export type ErrorDigestDelivery =
  { send: false } | { send: true; recipients: string[] | 'admins'; subjectPrefix: '[TOPTECH]' | '[TOPTECH DEV]' };

export function errorDigestDelivery(env: EmailEnv): ErrorDigestDelivery {
  const configured = (env.ERROR_DIGEST_TO ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);

  if (isProductionDeployment(env)) {
    return { send: true, recipients: configured.length ? configured : 'admins', subjectPrefix: '[TOPTECH]' };
  }
  return configured.length ? { send: true, recipients: configured, subjectPrefix: '[TOPTECH DEV]' } : { send: false };
}
