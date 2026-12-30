// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { JOB_APPLICATION_VALIDATION_ERROR } from '../../../convex/lib/jobApplicationValidation';
import { makeConvexTest, seedSignedInUser, type ConvexTestHarness } from '../_convex-test-setup';

async function seedJob(t: ConvexTestHarness, userId: Id<'users'>) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert('jobApplications', {
      userId,
      company: 'Existing Co',
      role: 'Engineer',
      status: 'applied',
      notes: 'Old notes',
      createdAt: now,
      updatedAt: now,
    }),
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const YESTERDAY = Date.now() - DAY_MS;
const NEXT_WEEK = Date.now() + 7 * DAY_MS;

describe('jobApplications live-tracker fields', () => {
  it('stores channel, referrer, contact, last interaction, next action and close reason on update', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await asUser.mutation(api.jobApplications.update, {
      id,
      channel: 'headhunter',
      referredBy: '  Ana López  ',
      contact: { name: ' Marta Ruiz ', role: ' Tech Recruiter ', linkedinUrl: 'https://www.linkedin.com/in/marta' },
      lastInteractionAt: YESTERDAY,
      nextAction: '  Entregar la prueba técnica  ',
      nextActionDueAt: NEXT_WEEK,
      closeReason: '  Salario por debajo del rango  ',
      closedBy: 'me',
    });

    expect(await asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      channel: 'headhunter',
      referredBy: 'Ana López',
      contact: { name: 'Marta Ruiz', role: 'Tech Recruiter', linkedinUrl: 'https://www.linkedin.com/in/marta' },
      lastInteractionAt: YESTERDAY,
      nextAction: 'Entregar la prueba técnica',
      nextActionDueAt: NEXT_WEEK,
      closeReason: 'Salario por debajo del rango',
      closedBy: 'me',
    });
  });

  it('accepts the new fields on create', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedSignedInUser(t);

    const id = await asUser.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'Data Analyst',
      status: 'applied',
      channel: 'easy_apply',
      nextAction: 'Escribir al recruiter',
      nextActionDueAt: NEXT_WEEK,
    });

    expect(await asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      channel: 'easy_apply',
      nextAction: 'Escribir al recruiter',
      nextActionDueAt: NEXT_WEEK,
    });
  });

  it('clears the fields named in `clear`', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);
    await asUser.mutation(api.jobApplications.update, {
      id,
      nextAction: 'Llamar',
      nextActionDueAt: NEXT_WEEK,
      contact: { name: 'Marta' },
    });

    await asUser.mutation(api.jobApplications.update, { id, clear: ['nextAction', 'nextActionDueAt', 'notes'] });

    const row = await asUser.query(api.jobApplications.getById, { id });
    expect(row?.nextAction).toBeUndefined();
    expect(row?.nextActionDueAt).toBeUndefined();
    expect(row?.notes).toBeUndefined();
    expect(row?.contact).toEqual({ name: 'Marta' });
  });

  it('refuses to set and clear the same field in one call', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await expect(
      asUser.mutation(api.jobApplications.update, { id, notes: 'x', clear: ['notes'] }),
    ).rejects.toMatchObject({
      data: { code: JOB_APPLICATION_VALIDATION_ERROR, field: 'notes', reason: 'INVALID_VALUE' },
    });
  });

  it.each([
    [{ referredBy: 'x'.repeat(161) }, 'referredBy', 'TOO_LONG'],
    [{ nextAction: 'x'.repeat(501) }, 'nextAction', 'TOO_LONG'],
    [{ closeReason: 'x'.repeat(1_001) }, 'closeReason', 'TOO_LONG'],
    [{ contact: { linkedinUrl: 'javascript:alert(1)' } }, 'contactLinkedinUrl', 'INVALID_URL'],
    [{ contact: { name: 'x'.repeat(121) } }, 'contactName', 'TOO_LONG'],
    [{ contact: { name: '   ' } }, 'contact', 'REQUIRED'],
    [{ lastInteractionAt: -1 }, 'lastInteractionAt', 'INVALID_NUMBER'],
    [{ nextActionDueAt: Number.NaN }, 'nextActionDueAt', 'INVALID_NUMBER'],
  ] as const)('rejects invalid input %j', async (fields, field, reason) => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await expect(asUser.mutation(api.jobApplications.update, { id, ...fields })).rejects.toMatchObject({
      data: { code: JOB_APPLICATION_VALIDATION_ERROR, field, reason },
    });
  });

  it('merges a partial contact into the stored one; an empty part removes it', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);
    await asUser.mutation(api.jobApplications.update, {
      id,
      contact: { name: 'Marta', role: 'Recruiter', linkedinUrl: 'https://www.linkedin.com/in/marta' },
    });

    await asUser.mutation(api.jobApplications.update, { id, contact: { role: 'Head of Talent', linkedinUrl: '' } });

    expect((await asUser.query(api.jobApplications.getById, { id }))?.contact).toEqual({
      name: 'Marta',
      role: 'Head of Talent',
    });
  });

  it('rejects tracker dates outside five years back and one year ahead', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);
    const tooFar = Date.now() + 2 * 365 * 24 * 60 * 60 * 1000;

    await expect(asUser.mutation(api.jobApplications.update, { id, nextActionDueAt: tooFar })).rejects.toMatchObject({
      data: { code: JOB_APPLICATION_VALIDATION_ERROR, field: 'nextActionDueAt', reason: 'INVALID_RANGE' },
    });
    await expect(asUser.mutation(api.jobApplications.update, { id, lastInteractionAt: 1 })).rejects.toMatchObject({
      data: { code: JOB_APPLICATION_VALIDATION_ERROR, field: 'lastInteractionAt', reason: 'INVALID_RANGE' },
    });
  });

  it('records followedUpAt and clears it', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await asUser.mutation(api.jobApplications.update, { id, followedUpAt: YESTERDAY });
    expect((await asUser.query(api.jobApplications.getById, { id }))?.followedUpAt).toBe(YESTERDAY);
    await asUser.mutation(api.jobApplications.update, { id, clear: ['followedUpAt'] });
    expect((await asUser.query(api.jobApplications.getById, { id }))?.followedUpAt).toBeUndefined();
  });

  it('replaces interview dates in the same write as the other fields', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);
    const soon = Date.now() + 3 * 24 * 60 * 60 * 1000;

    await asUser.mutation(api.jobApplications.update, {
      id,
      nextAction: 'Preparar entrevista',
      interviewDates: [soon],
    });

    expect(await asUser.query(api.jobApplications.getById, { id })).toMatchObject({
      nextAction: 'Preparar entrevista',
      interviewDates: [soon],
      interviewAt: soon,
      status: 'interviewing',
    });
  });

  it('keeps an explicit status when interview dates come in the same call', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await asUser.mutation(api.jobApplications.update, {
      id,
      status: 'rejected',
      interviewDates: [Date.now() - 24 * 60 * 60 * 1000],
    });

    expect((await asUser.query(api.jobApplications.getById, { id }))?.status).toBe('rejected');
  });

  it("does not let a user edit another user's application", async () => {
    const t = makeConvexTest();
    const { userId } = await seedSignedInUser(t, { email: 'owner@example.com' });
    const { asUser: intruder } = await seedSignedInUser(t, { email: 'intruder@example.com' });
    const id = await seedJob(t, userId);

    await expect(intruder.mutation(api.jobApplications.update, { id, nextAction: 'x' })).rejects.toThrow('Not found');
  });

  it('records no Laura check-in when an edit moves the status to interviewing (coaching ended)', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedSignedInUser(t);
    const id = await seedJob(t, userId);

    await asUser.mutation(api.jobApplications.update, { id, status: 'interviewing' });

    const checkIns = await t.run((ctx) =>
      ctx.db
        .query('lauraCheckIns')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
    );
    expect(checkIns).toEqual([]);
  });
});
