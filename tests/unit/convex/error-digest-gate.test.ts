// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { errorDigestDelivery } from '../../../convex/lib/errorDigestGate';

const PROD = { CONVEX_CLOUD_URL: 'https://happy-animal-123.convex.cloud' };
const DEV = { CONVEX_CLOUD_URL: 'https://cool-otter-456.convex.cloud' };

describe('error digest delivery', () => {
  it('production mails every admin under the [TOPTECH] subject when no override is set', () => {
    expect(errorDigestDelivery(PROD)).toEqual({ send: true, recipients: 'admins', subjectPrefix: '[TOPTECH]' });
  });

  it('production honours ERROR_DIGEST_TO', () => {
    expect(errorDigestDelivery({ ...PROD, ERROR_DIGEST_TO: ' a@x.com , b@x.com,' })).toEqual({
      send: true,
      recipients: ['a@x.com', 'b@x.com'],
      subjectPrefix: '[TOPTECH]',
    });
  });

  it('a non-production deployment never falls back to the admin list', () => {
    expect(errorDigestDelivery(DEV)).toEqual({ send: false });
    expect(errorDigestDelivery({})).toEqual({ send: false });
  });

  it('a non-production deployment sends only to ERROR_DIGEST_TO, marked as dev', () => {
    expect(errorDigestDelivery({ ...DEV, ERROR_DIGEST_TO: 'me@x.com' })).toEqual({
      send: true,
      recipients: ['me@x.com'],
      subjectPrefix: '[TOPTECH DEV]',
    });
  });
});
