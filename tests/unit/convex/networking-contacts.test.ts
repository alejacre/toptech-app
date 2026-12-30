// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest, seedSignedInUser } from '../_convex-test-setup';

describe('networking contacts', () => {
  it('creates, lists, edits and removes the caller’s contacts', async () => {
    const t = makeConvexTest();
    const { asUser: as } = await seedSignedInUser(t, { email: 'me@example.com' });

    const id = await as.mutation(api.networkingContacts.create, {
      name: '  Ana López ',
      company: 'Acme',
      role: 'Data Lead',
      linkedinUrl: 'https://www.linkedin.com/in/ana',
      canRefer: true,
      notes: 'Compañera de máster',
    });
    expect(await as.query(api.networkingContacts.list, {})).toEqual([
      expect.objectContaining({ _id: id, name: 'Ana López', company: 'Acme', canRefer: true, source: 'manual' }),
    ]);

    await as.mutation(api.networkingContacts.update, { id, role: 'Head of Data', clear: ['notes'] });
    const [row] = await as.query(api.networkingContacts.list, {});
    expect(row).toMatchObject({ role: 'Head of Data' });
    expect(row.notes).toBeUndefined();

    await as.mutation(api.networkingContacts.remove, { id });
    expect(await as.query(api.networkingContacts.list, {})).toEqual([]);
  });

  it('validates input and keeps contacts private to their owner', async () => {
    const t = makeConvexTest();
    const { asUser: owner } = await seedSignedInUser(t, { email: 'owner@example.com' });
    const { asUser: other } = await seedSignedInUser(t, { email: 'other@example.com' });
    const id = await owner.mutation(api.networkingContacts.create, { name: 'Ana' });

    await expect(owner.mutation(api.networkingContacts.create, { name: '   ' })).rejects.toThrow();
    await expect(
      owner.mutation(api.networkingContacts.create, { name: 'X', linkedinUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow();
    await expect(t.mutation(api.networkingContacts.create, { name: 'Anon' })).rejects.toThrow();
    expect(await other.query(api.networkingContacts.list, {})).toEqual([]);
    await expect(other.mutation(api.networkingContacts.update, { id, name: 'Hacked' })).rejects.toThrow('Not found');
    await expect(other.mutation(api.networkingContacts.remove, { id })).rejects.toThrow('Not found');
  });

  it('links a contact as the referrer of an application, only the caller’s own, and unlinks it on removal', async () => {
    const t = makeConvexTest();
    const { userId, asUser: as } = await seedSignedInUser(t, { email: 'me@example.com' });
    const { asUser: other } = await seedSignedInUser(t, { email: 'other@example.com' });
    const now = Date.now();
    const jobId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId,
        company: 'Acme',
        role: 'Analyst',
        status: 'applied',
        createdAt: now,
        updatedAt: now,
      }),
    );
    const mine = await as.mutation(api.networkingContacts.create, { name: 'Ana López', company: 'Acme' });
    const theirs = await other.mutation(api.networkingContacts.create, { name: 'Eve' });

    await as.mutation(api.jobApplications.update, { id: jobId, referredByContactId: mine });
    expect(await as.query(api.jobApplications.getById, { id: jobId })).toMatchObject({
      referredByContactId: mine,
      referredBy: 'Ana López',
      referral: true,
    });
    await expect(as.mutation(api.jobApplications.update, { id: jobId, referredByContactId: theirs })).rejects.toThrow(
      'Contact not found',
    );
    await expect(
      as.mutation(api.jobApplications.update, { id: jobId, referredByContactId: mine, clear: ['referral'] }),
    ).rejects.toThrow();

    expect(await as.query(api.networkingContacts.list, {})).toEqual(
      expect.arrayContaining([expect.objectContaining({ _id: mine, referredApplications: 1 })]),
    );

    await as.mutation(api.networkingContacts.remove, { id: mine });
    const job = await as.query(api.jobApplications.getById, { id: jobId });
    expect(job?.referredByContactId).toBeUndefined();
    expect(job?.referredBy).toBe('Ana López');
  });
});
