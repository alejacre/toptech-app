// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveAdminGate } from '@/lib/admin/server-gate';

describe('resolveAdminGate', () => {
  it('sends anonymous visitors to the login flow with the admin return hint', () => {
    expect(resolveAdminGate(null, false)).toEqual({ kind: 'redirect', href: '/auth/login?from=admin' });
    // A token without a user row (deleted account) is treated as anonymous.
    expect(resolveAdminGate(null, true)).toEqual({ kind: 'redirect', href: '/auth/login?from=admin' });
  });

  it('sends authenticated non-admins to the not-an-admin screen', () => {
    expect(resolveAdminGate({ isAdmin: false }, true)).toEqual({ kind: 'redirect', href: '/admin/login' });
    expect(resolveAdminGate({}, true)).toEqual({ kind: 'redirect', href: '/admin/login' });
  });

  it('lets admins through', () => {
    expect(resolveAdminGate({ isAdmin: true }, true)).toEqual({ kind: 'allow' });
  });
});
