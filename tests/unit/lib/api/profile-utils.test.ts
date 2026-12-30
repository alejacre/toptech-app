// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AuthContext } from '@/lib/api/with-auth';

vi.mock('../../../../convex/_generated/api', () => ({
  api: { onboarding: { getMyProfile: 'onboarding:getMyProfile' } },
}));

vi.mock('@/lib/ai/utils/profile-context', () => ({
  buildProfileContextBlock: vi.fn().mockReturnValue('profile block'),
  buildConfirmedFactsBlock: vi
    .fn()
    .mockReturnValue('<USER_CONFIRMED_FACTS>\nSkills clave: dbt\n</USER_CONFIRMED_FACTS>'),
}));

import { fetchProfileBlocks, fetchProfileContext } from '@/lib/api/profile-utils';

function makeAuth(queryFn: ReturnType<typeof vi.fn>): AuthContext {
  return {
    email: 'test@example.com',
    userId: 'user_1' as AuthContext['userId'],
    convex: { query: queryFn } as unknown as AuthContext['convex'],
  };
}

describe('fetchProfileContext', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return profile context when profile exists', async () => {
    const auth = makeAuth(vi.fn().mockResolvedValue({ summary: 'dev', structuredProfile: {} }));
    const result = await fetchProfileContext(auth, 'es');
    expect(result).toBe('profile block');
  });

  it('has no context without a profile', async () => {
    const auth = makeAuth(vi.fn().mockResolvedValue(null));
    expect(await fetchProfileContext(auth, 'es')).toBeUndefined();
  });

  it('degrades to no context when the profile read fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const auth = makeAuth(vi.fn().mockRejectedValue(new Error('Convex down')));
    expect(await fetchProfileContext(auth, 'es')).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('fetchProfileBlocks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the personalization block and the factual subset separately', async () => {
    const query = vi.fn().mockResolvedValue({ summary: 's', structuredProfile: { keySkills: ['dbt'] } });

    const blocks = await fetchProfileBlocks(makeAuth(query), 'es');

    expect(blocks.profileContext).toBe('profile block');
    expect(blocks.confirmedFacts).toContain('<USER_CONFIRMED_FACTS>');
  });

  it('returns empty blocks when the user has no profile', async () => {
    const blocks = await fetchProfileBlocks(makeAuth(vi.fn().mockResolvedValue(null)), 'es');

    expect(blocks).toEqual({});
  });
});
