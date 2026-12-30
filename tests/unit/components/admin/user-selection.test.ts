// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getSelectedUsers, type UserWithCredits } from '@/components/admin/details/users/types';

function user(id: string, email: string): UserWithCredits {
  return {
    id: id as UserWithCredits['id'],
    email,
    createdAt: 1,
    newsletterStatus: null,
    isBlocked: false,
    isWhitelisted: false,
    credits: {
      cvRoast: { used: 0, limit: null },
      salary: { used: 0, limit: null },
      linkedin: { used: 0, limit: null },
      mockInterview: { used: 0, limit: null },
      coverLetter: { used: 0, limit: null },
      resumeBuilder: { used: 0, limit: null },
      jobFit: { used: 0, limit: null },
      selfMapping: { used: 0, limit: null },
    },
  };
}

describe('getSelectedUsers', () => {
  it('selects by stable user id even when two accounts share an email', () => {
    const first = user('user-1', 'duplicate@example.com');
    const second = user('user-2', 'duplicate@example.com');

    expect(getSelectedUsers([first, second], new Set(['user-2']))).toEqual([second]);
  });

  it('does not select accounts with an empty shared email unless their id is selected', () => {
    const first = user('user-1', '');
    const second = user('user-2', '');

    expect(getSelectedUsers([first, second], new Set(['user-1']))).toEqual([first]);
  });
});
